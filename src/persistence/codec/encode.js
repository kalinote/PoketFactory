import {
  AMBIENT_TEMP,
  CAST_MOLDS,
  CHAMBER_MOD_ROLES,
  COLS,
  GAME_VERSION,
  INTAKE_BASE_RPM,
  INTAKE_MAX_RPM,
  INTAKE_MIN_RPM,
  PACKER_DEFAULT_COUNT,
  PACKER_DEFAULT_INTERVAL,
  PACKER_MAX_ITEMS,
  ROWS,
  SMELTER_MAX_TEMP_C,
  TANK_MOD_ROLES,
} from '@/data/balance'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { BTYPE_LIST, FLUID_LIST, ITEM_LIST, RECIPE_LIST } from '@/persistence/codec/tables'
import { BitWriter } from '@/persistence/codec/bits'
import { EMERGENT_RULES } from '@/data/reactions'
import { ENG_PERKS } from '@/data/stages'
import { FORM_LIST, SUBSTANCE_LIST } from '@/data/substances'
import { MERGER_MODES } from '@/data/buildings'
import { compSignature, normalizeComp } from '@/simulation/chemistry/substances'
import { crc8, deflateRaw, toBase64Url } from '@/persistence/codec/envelope'
import { ensureFluidsMap } from '@/simulation/fluid/properties'
import { getChamberFuelInMask, getChamberGasOutMask, getChamberSolidOutMask } from '@/buildings/chambers'
import { getGasSepOutMask, getPortFilterList } from '@/buildings/ports'
import { isBeltType, isFluidContainer, isPipeType, isThermalChamber } from '@/buildings/kinds'
import { isTank } from '@/buildings/tanks'
import { storageItemKey, storageItemTemp } from '@/buildings/items'

export async function encodeSaveString(game) {
  const bw = new BitWriter()
  bw.writeVarUint(GAME_VERSION)

  const seedBytes = new TextEncoder().encode(game.world.mapSeed)
  bw.writeVarUint(seedBytes.length)
  for (let i = 0; i < seedBytes.length; i++) bw.write(seedBytes[i], 8)

  bw.writeVarUint(game.economy.coins)
  bw.writeVarUint(game.progress.orderIndex)
  bw.writeVarUint(game.progress.orderProgress)
  bw.write(game.runtime.placeDir & 3, 2)
  bw.write(game.runtime.speedMult === 2 ? 1 : 0, 1)
  bw.write(game.runtime.creativeMode ? 1 : 0, 1)

  const list = []
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = game.world.grid[y][x]
      if (b) list.push({ pos: y * COLS + x, b })
    }
  }

  // Build deduplicated composition palette (compPalette) across all solid entities in the world
  const compPalette = []
  const compPaletteMap = new Map()
  const registerMatComp = (mat) => {
    if (!mat) return -1
    if (mat.kind === 'package' && Array.isArray(mat.items)) {
      for (const it of mat.items) if (it && it.mat) registerMatComp(it.mat)
      return -1
    }
    if (!mat.comp) return -1
    const norm = normalizeComp(mat.comp)
    const sig = compSignature(norm)
    if (compPaletteMap.has(sig)) return compPaletteMap.get(sig)
    const idx = compPalette.length
    compPalette.push(norm)
    compPaletteMap.set(sig, idx)
    return idx
  }
  for (const { b } of list) {
    if ((isBeltType(b.type) || b.type === 'splitter') && b.item && b.item.mat) registerMatComp(b.item.mat)
    else if (b.type === 'storage') {
      for (const it of b.items || []) if (it && typeof it === 'object' && it.mat) registerMatComp(it.mat)
    } else if (b.type === 'merger') {
      for (const sd of ['L', 'C', 'R'])
        if (b.inSlots[sd] && b.inSlots[sd].mat) registerMatComp(b.inSlots[sd].mat)
      for (const q of b.syncQueue || []) if (q && typeof q === 'object' && q.mat) registerMatComp(q.mat)
    } else if (isTank(b.type) || isThermalChamber(b.type)) {
      for (const s of b.solids || []) if (s && s.mat) registerMatComp(s.mat)
      for (const s of b.outputQueue || []) if (s && s.mat) registerMatComp(s.mat)
    } else if (b.type === 'caster') {
      if (b.activeMat) registerMatComp(b.activeMat)
      if (b.outputMat) registerMatComp(b.outputMat)
    } else if (b.type === 'packer') {
      for (const s of b.buf || []) if (s && s.mat) registerMatComp(s.mat)
      for (const s of b.outQueue || []) if (s && s.mat) registerMatComp(s.mat)
    } else if (b.type === 'bottler') {
      for (const s of b.outQueue || []) if (s && s.mat) registerMatComp(s.mat)
    }
  }

  // Write compPalette header
  bw.writeVarUint(compPalette.length)
  for (const comp of compPalette) {
    const ents = Object.entries(comp).filter(([k, v]) => v > 0.001 && SUBSTANCE_LIST.indexOf(k) >= 0)
    bw.writeVarUint(ents.length)
    for (const [k, v] of ents) {
      bw.writeVarUint(SUBSTANCE_LIST.indexOf(k))
      bw.write(Math.max(1, Math.min(100, Math.round(v * 100))), 7)
    }
  }

  const TEMP_ENC_OFFSET = 274 // Covers -273°C (0 K) .. +3821°C in 12 bits
  const writeTempCompact = (t) => {
    const clamped = Math.max(
      -TEMP_ENC_OFFSET,
      Math.min(4095 - TEMP_ENC_OFFSET, Math.round(typeof t === 'number' ? t : AMBIENT_TEMP)),
    )
    if (clamped === AMBIENT_TEMP) {
      bw.write(0, 1)
    } else {
      bw.write(1, 1)
      bw.write(clamped + TEMP_ENC_OFFSET, 12)
    }
  }
  const writePortFiltersCompact = (b) => {
    let mask = 0
    for (let d = 0; d < 4; d++) {
      if (getPortFilterList(b, d).length > 0) mask |= 1 << d
    }
    bw.write(mask, 4)
    for (let d = 0; d < 4; d++) {
      if ((mask & (1 << d)) === 0) continue
      const flt = getPortFilterList(b, d)
      bw.writeVarUint(flt.length)
      for (const k of flt) {
        const iIdx = ITEM_LIST.indexOf(k)
        if (iIdx >= 0) {
          bw.write(0, 1)
          bw.writeVarUint(iIdx)
        } else {
          const fIdx = FLUID_LIST.indexOf(k)
          bw.write(1, 1)
          bw.writeVarUint(Math.max(0, fIdx))
        }
      }
    }
  }
  const writeActiveRuleCompact = (b) => {
    const rIdx = b.activeRuleId ? EMERGENT_RULES.findIndex((r) => r.id === b.activeRuleId) + 1 : 0
    bw.writeVarUint(rIdx)
    if (rIdx > 0) bw.writeVarUint(Math.max(0, Math.min(999, Math.round((b.progress || 0) * 1000))))
  }
  const writeFluidBufCompact = (map, scale = 100) => {
    const entries = Object.entries(map || {})
      .filter(([k, v]) => v > 0.005 && FLUID_LIST.indexOf(k) >= 0)
      .slice(0, 15)
    bw.write(entries.length, 4)
    for (const [k, v] of entries) {
      bw.writeVarUint(FLUID_LIST.indexOf(k))
      bw.writeVarUint(Math.max(0, Math.round(v * scale)))
    }
  }
  const writeMatCompact = (mat) => {
    if (!mat) {
      bw.write(0, 2)
      return
    }
    if (mat.kind === 'canister') {
      bw.write(2, 2)
      bw.write(mat.fluidKind === 'gas' ? 1 : 0, 1)
      writeTempCompact(mat.temp)
      writeFluidBufCompact(mat.fluids, 100)
      return
    }
    if (mat.kind === 'package' && Array.isArray(mat.items)) {
      const arr = mat.items.slice(0, PACKER_MAX_ITEMS)
      bw.write(3, 2)
      bw.writeVarUint(arr.length)
      for (const it of arr) {
        const idx = Math.max(0, ITEM_LIST.indexOf(it.type))
        bw.write(idx, 4)
        writeTempCompact(it.temp)
        writeMatCompact(it.mat && it.mat.kind === 'package' ? null : it.mat)
      }
      return
    }
    if (!mat.comp) {
      bw.write(0, 2)
      return
    }
    const pIdx = registerMatComp(mat)
    if (pIdx < 0) {
      bw.write(0, 2)
      return
    }
    const fIdx = Math.max(0, FORM_LIST.indexOf(mat.form || 'gear'))
    bw.write(1, 2)
    bw.writeVarUint(fIdx)
    bw.writeVarUint(pIdx)
  }

  bw.writeVarUint(list.length)
  for (const { pos, b } of list) {
    const tIdx = BTYPE_LIST.indexOf(b.type)
    bw.write(pos, 12)
    bw.write(tIdx, 6)
    bw.write(b.dir & 3, 2)

    if (isBeltType(b.type) || b.type === 'splitter') {
      const iIdx = b.item ? ITEM_LIST.indexOf(b.item.type) + 1 : 0
      bw.write(iIdx, 4)
      if (iIdx > 0) {
        writeTempCompact(b.item.temp)
        writeMatCompact(b.item.mat)
        const mpPct = Math.max(0, Math.min(100, Math.round((b.item.meltProg || 0) * 100)))
        if (mpPct > 0) {
          bw.write(1, 1)
          bw.write(mpPct, 7)
        } else {
          bw.write(0, 1)
        }
      }
      if (b.type === 'splitter') bw.write((b.rr || 0) % 3, 2)
    } else if (b.type === 'storage') {
      bw.write(b.outPaused ? 1 : 0, 1)
      bw.write((typeof b.outMask === 'number' ? b.outMask : 1 << (b.dir & 3)) & 15, 4)
      bw.write((b.closedMask || 0) & 15, 4)
      const runs = []
      for (const it of b.items) {
        const k = storageItemKey(it)
        if (ITEM_LIST.indexOf(k) < 0) continue
        const tVal = Math.round(storageItemTemp(it))
        const mObj = typeof it === 'object' && it && it.mat ? it.mat : null
        const sig = `${k}|${tVal}|${mObj ? (mObj.kind ? JSON.stringify(mObj) : mObj.comp ? (mObj.form || 'gear') + ':' + compSignature(mObj.comp) : '') : ''}`
        const prev = runs.length > 0 ? runs[runs.length - 1] : null
        if (prev && prev.sig === sig) prev.cnt += 1
        else runs.push({ sig, k, tVal, mObj, cnt: 1 })
      }
      bw.writeVarUint(runs.length)
      for (const r of runs) {
        bw.write(ITEM_LIST.indexOf(r.k), 4)
        bw.writeVarUint(r.cnt)
        writeTempCompact(r.tVal)
        writeMatCompact(r.mObj)
      }
      writePortFiltersCompact(b)
    } else if (b.type === 'merger') {
      const mIdx = Math.max(
        0,
        MERGER_MODES.findIndex((m) => m.id === b.mode),
      )
      bw.write(mIdx, 3)
      for (const sd of ['L', 'C', 'R']) {
        const iIdx = b.inSlots[sd] ? ITEM_LIST.indexOf(b.inSlots[sd].type) + 1 : 0
        bw.write(iIdx, 4)
        if (iIdx > 0) {
          writeTempCompact(b.inSlots[sd].temp)
          writeMatCompact(b.inSlots[sd].mat)
        }
      }
      const qList = Array.isArray(b.syncQueue)
        ? b.syncQueue
            .map((q) => (typeof q === 'string' ? { type: q, temp: AMBIENT_TEMP, mat: null } : q))
            .filter((q) => q && ITEM_LIST.indexOf(q.type) >= 0)
            .slice(0, 7)
        : []
      bw.write(qList.length, 3)
      for (const q of qList) {
        bw.write(ITEM_LIST.indexOf(q.type) + 1, 4)
        writeTempCompact(q.temp)
        writeMatCompact(q.mat)
      }
    } else if (isFluidContainer(b.type)) {
      if (b.type === 'valve') {
        bw.write(b.open ? 1 : 0, 1)
        bw.write(Math.max(0, Math.min(100, Math.round((b.flowRate ?? 1.0) * 100))), 7)
      }
      writeFluidBufCompact(ensureFluidsMap(b), 10)
      writeTempCompact(b.temp)
      if (isTank(b.type)) {
        bw.write(b.ventOpen ? 1 : 0, 1)
        const tSol = (b.solids || []).slice(0, 256).filter((s) => ITEM_LIST.indexOf(s.type) >= 0)
        bw.writeVarUint(tSol.length)
        for (const s of tSol) {
          bw.writeVarUint(ITEM_LIST.indexOf(s.type))
          writeTempCompact(typeof s.temp === 'number' ? s.temp : b.temp)
          writeMatCompact(s.mat)
        }
        bw.write((b.topPortMask || 0) & 15, 4)
        bw.write((b.closedMask || 0) & 15, 4)
        writePortFiltersCompact(b)
        writeActiveRuleCompact(b)
      }
      if (isPipeType(b.type)) {
        bw.write((b.closedMask || 0) & 15, 4)
      }
    } else if (b.type === 'intake') {
      const bmIdx = b.blowMode === 'env' ? 1 : b.blowMode === 'pipe' ? 2 : 0
      bw.write(bmIdx, 2)
      const rpm = Math.max(
        INTAKE_MIN_RPM,
        Math.min(INTAKE_MAX_RPM, Math.round(typeof b.targetRpm === 'number' ? b.targetRpm : INTAKE_BASE_RPM)),
      )
      bw.writeVarUint(rpm)
    } else if (b.type === 'gas_sep') {
      bw.write(getGasSepOutMask(b) & 15, 4)
      bw.write((b.closedMask || 0) & 15, 4)
      writePortFiltersCompact(b)
    } else if (b.type === 'heat_pipe') {
      bw.write((b.closedMask || 0) & 15, 4)
      writeTempCompact(b.temp)
    } else if (b.type === 'heat_exchanger') {
      writeTempCompact(b.temp)
      bw.write((b.closedMask || 0) & 15, 4)
      bw.write((b.fluidClosedMask || 0) & 15, 4)
      writeFluidBufCompact(ensureFluidsMap(b), 10)
    } else if (b.type === 'electrolyzer') {
      bw.write(b.h2OutDir >= 0 ? b.h2OutDir & 3 : 4, 3)
      bw.write(b.o2OutDir >= 0 ? b.o2OutDir & 3 : 4, 3)
      bw.write((b.closedMask || 0) & 15, 4)
    } else if (b.type === 'cell') {
      bw.write((b.closedMask || 0) & 15, 4)
      const cmIdx = b.cellMode === 'discharge' ? 1 : b.cellMode === 'charge' ? 2 : 0
      bw.write(cmIdx, 2)
      writeTempCompact(b.temp ?? AMBIENT_TEMP)
      const anL = (b.anode || []).slice(0, 12).filter((s) => ITEM_LIST.indexOf(s.type) >= 0)
      bw.write(anL.length, 4)
      for (const s of anL) bw.write(ITEM_LIST.indexOf(s.type), 4)
      const caL = (b.cathode || []).slice(0, 12).filter((s) => ITEM_LIST.indexOf(s.type) >= 0)
      bw.write(caL.length, 4)
      for (const s of caL) bw.write(ITEM_LIST.indexOf(s.type), 4)
      writeFluidBufCompact(b.electrolyte, 100)
      writeFluidBufCompact(b.gasIn, 1)
      bw.writeVarUint(Math.max(0, Math.min(999, Math.round((b.pbRxnProg || 0) * 1000))))
      bw.writeVarUint(Math.max(0, Math.min(999, Math.round((b.pbChargeProg || 0) * 1000))))
      bw.writeVarUint(Math.max(0, Math.min(999, Math.round((b.ironConsFrac || 0) * 1000))))
    } else if (b.type === 'tank_ext') {
      const mrIdx = Math.max(
        0,
        TANK_MOD_ROLES.findIndex((m) => m.id === (b.modRole || 'cap')),
      )
      bw.write(mrIdx, 2)
      bw.write((b.topPortMask || 0) & 15, 4)
      bw.write((b.closedMask || 0) & 15, 4)
      writePortFiltersCompact(b)
    } else if (b.type === 'chamber_ext') {
      const mrIdx = Math.max(
        0,
        CHAMBER_MOD_ROLES.findIndex((m) => m.id === (b.modRole || 'port')),
      )
      bw.write(mrIdx, 2)
      bw.write((b.closedMask || 0) & 15, 4)
      bw.write(getChamberSolidOutMask(b), 4)
      bw.write(getChamberGasOutMask(b), 4)
      bw.write(getChamberFuelInMask(b), 4)
      writePortFiltersCompact(b)
    } else if (b.type === 'coal_gen') {
      bw.write(b.burning ? 1 : 0, 1)
      bw.write(Math.min(3, b.fuelQueue.length), 2)
    } else if (b.type === 'miner') {
      bw.write(b.outputItem ? 1 : 0, 1)
    } else if (isThermalChamber(b.type)) {
      bw.write((b.closedMask || 0) & 15, 4)
      bw.write(b.burnEnabled ? 1 : 0, 1)
      bw.writeVarUint(
        Math.max(
          0,
          Math.min(SMELTER_MAX_TEMP_C, Math.round(typeof b.targetTempC === 'number' ? b.targetTempC : 750)),
        ),
      )
      bw.writeVarUint(Math.max(0, Math.round((b.backPressBar || 0) * 10)))
      writeTempCompact(b.chamberTemp)
      const sList = (b.solids || []).slice(0, 15).filter((s) => ITEM_LIST.indexOf(s.type) >= 0)
      bw.write(sList.length, 4)
      for (const s of sList) {
        bw.write(ITEM_LIST.indexOf(s.type), 4)
        writeTempCompact(s.temp)
        writeMatCompact(s.mat)
      }
      const fList = (b.fuelBuf || []).slice(0, 15).filter((s) => ITEM_LIST.indexOf(s.type) >= 0)
      bw.write(fList.length, 4)
      for (const s of fList) bw.write(ITEM_LIST.indexOf(s.type), 4)
      bw.writeVarUint(Math.max(0, Math.round((b.waterInL || 0) * 100)))
      bw.writeVarUint(Math.max(0, Math.round((b.ch3ohInL || 0) * 100)))
      bw.write(getChamberSolidOutMask(b), 4)
      bw.write(getChamberGasOutMask(b), 4)
      bw.write(getChamberFuelInMask(b), 4)
      writePortFiltersCompact(b)
      writeActiveRuleCompact(b)
      writeFluidBufCompact(b.gasesIn, 100)
      writeFluidBufCompact(b.gasOutBuf, 100)
      writeFluidBufCompact(b.liqOutBuf, 100)
      const oqList = (b.outputQueue || []).slice(0, 15).filter((s) => s && ITEM_LIST.indexOf(s.type) >= 0)
      bw.write(oqList.length, 4)
      for (const s of oqList) {
        bw.writeVarUint(ITEM_LIST.indexOf(s.type))
        writeTempCompact(typeof s.temp === 'number' ? s.temp : b.chamberTemp)
        writeMatCompact(s.mat)
      }
    } else if (b.type === 'caster') {
      const mdIdx = Math.max(
        0,
        CAST_MOLDS.findIndex((m) => m.id === (b.mold || 'gear')),
      )
      bw.write(mdIdx, 3)
      writeTempCompact(b.temp)
      writeFluidBufCompact(b.inFluids, 10)
      writeTempCompact(b.inTemp)
      bw.write(b.crafting && b.activeMat ? 1 : 0, 1)
      if (b.crafting && b.activeMat) {
        writeMatCompact(b.activeMat)
        writeTempCompact(b.castTemp)
        bw.writeVarUint(Math.max(0, Math.min(1000, Math.round((b.progress || 0) * 1000))))
      }
      const oIdx = b.outputItem ? ITEM_LIST.indexOf(b.outputItem) + 1 : 0
      bw.write(oIdx, 4)
      if (oIdx > 0) {
        writeTempCompact(b.outputTemp)
        writeMatCompact(b.outputMat)
      }
    } else if (b.type === 'assembler') {
      const rIdx = Math.max(0, RECIPE_LIST.indexOf(b.recipe))
      bw.write(rIdx, 2)
      bw.write(b.crafting ? 1 : 0, 1)
      bw.write(b.outputItem ? 1 : 0, 1)
      const rec = ASSEMBLER_RECIPES[b.recipe]
      for (const k of Object.keys(rec.inputs)) {
        bw.write(Math.min(3, b.buffer[k] || 0), 2)
      }
    } else if (b.type === 'packer') {
      bw.write(b.mode === 'unpack' ? 1 : 0, 1)
      bw.write(b.packPolicy === 'timer' ? 1 : 0, 1)
      bw.writeVarUint(
        Math.max(1, Math.min(60, Math.round((b.packIntervalSec ?? PACKER_DEFAULT_INTERVAL) * 2))),
      )
      bw.write(
        Math.max(1, Math.min(PACKER_MAX_ITEMS, Math.round(b.packTargetCount ?? PACKER_DEFAULT_COUNT))) - 1,
        4,
      )
      bw.writeVarUint(Math.max(0, Math.round((b.packTimer || 0) * 10)))
      const bf = (b.buf || []).slice(0, PACKER_MAX_ITEMS)
      bw.writeVarUint(bf.length)
      for (const it of bf) {
        bw.write(Math.max(0, ITEM_LIST.indexOf(it.type)), 4)
        writeTempCompact(it.temp)
        writeMatCompact(it.mat)
      }
      const oq = (b.outQueue || []).slice(0, PACKER_MAX_ITEMS)
      bw.writeVarUint(oq.length)
      for (const it of oq) {
        bw.write(Math.max(0, ITEM_LIST.indexOf(it.type)), 4)
        writeTempCompact(it.temp)
        writeMatCompact(it.mat)
      }
    } else if (b.type === 'bottler') {
      bw.write(b.mode === 'empty' ? 1 : 0, 1)
      writeTempCompact(b.temp)
      writeFluidBufCompact(ensureFluidsMap(b), 100)
      const oq = (b.outQueue || []).slice(0, 4)
      bw.writeVarUint(oq.length)
      for (const it of oq) {
        bw.write(Math.max(0, ITEM_LIST.indexOf(it.type)), 4)
        writeTempCompact(it.temp)
        writeMatCompact(it.mat)
      }
    }
  }

  const delivEntries = Object.entries(game.economy.deliveredCounts || {}).filter(
    ([k, v]) => v > 0 && ITEM_LIST.indexOf(k) >= 0,
  )
  bw.write(Math.min(15, delivEntries.length), 4)
  for (const [k, v] of delivEntries.slice(0, 15)) {
    bw.write(ITEM_LIST.indexOf(k), 4)
    bw.writeVarUint(v)
  }
  const delivFluidEntries = Object.entries(game.economy.deliveredFluids || {}).filter(
    ([k, v]) => v > 0.05 && FLUID_LIST.indexOf(k) >= 0,
  )
  bw.write(Math.min(15, delivFluidEntries.length), 4)
  for (const [k, v] of delivFluidEntries.slice(0, 15)) {
    bw.write(FLUID_LIST.indexOf(k), 4)
    bw.writeVarUint(Math.round(v * 10))
  }
  bw.writeVarUint(game.progress.stageIndex)
  const stProgEntries = Object.entries(game.progress.stageProg || {}).filter(
    ([, v]) => typeof v === 'number' && v > 0,
  )
  bw.writeVarUint(stProgEntries.length)
  for (const [pk, pv] of stProgEntries) {
    const kb = new TextEncoder().encode(pk)
    bw.writeVarUint(kb.length)
    for (let j = 0; j < kb.length; j++) bw.write(kb[j], 8)
    bw.writeVarUint(Math.round(pv * 10))
  }
  bw.writeVarUint(game.progress.activePerks.length)
  for (const pid of game.progress.activePerks) {
    const pIdx = ENG_PERKS.findIndex((p) => p.id === pid)
    bw.writeVarUint(pIdx >= 0 ? pIdx : 0)
  }

  const raw = bw.finish()
  const deflated = await deflateRaw(raw)
  const useDeflate = deflated !== null && deflated.length < raw.length
  const payload = useDeflate ? deflated : raw

  // Envelope: [headerByte: bit0=deflate, bits1..7=formatVersion(1)] + payload + [crc8]
  const out = new Uint8Array(1 + payload.length + 1)
  out[0] = ((1 << 1) | (useDeflate ? 1 : 0)) & 0xff
  out.set(payload, 1)
  out[out.length - 1] = crc8(out.subarray(0, out.length - 1))
  return 'PF' + toBase64Url(out)
}
