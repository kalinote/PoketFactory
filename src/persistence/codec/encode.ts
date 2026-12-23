import { SUBSTANCES } from '@/data/species'
import { FLUIDS, SOLUTIONS, isFluidId, type FluidId } from '@/data/fluids'
import { isItemId, type ItemId } from '@/data/items'
import { getChamberFuelInMask, getChamberGasOutMask, getChamberSolidOutMask } from '@/buildings/chambers'
import { hasRotor, needsProcessState } from '../process'
import { hasIntake, isBelt, isChamber, isContainer, isPipe, isTankBuilding } from '@/buildings/guards'
import { storageItemKey, storageItemTemp } from '@/buildings/items'
import { getGasSepOutMask, getPortFilterList } from '@/buildings/ports'
import type { Building, Chamber, Tank } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts, Material, Item } from '@/core/types/material'
import {
  AMBIENT_TEMP,
  COLS,
  INTAKE_BASE_RPM,
  INTAKE_MAX_RPM,
  INTAKE_MIN_RPM,
  PACKER_DEFAULT_COUNT,
  PACKER_DEFAULT_INTERVAL,
  PACKER_MAX_ITEMS,
  ROWS,
  SMELTER_MAX_TEMP_C,
} from '@/data/balance'
import { serializeGame } from '../json/serialize'
import { atLevel } from '@/world/space/levels'
import { BitWriter } from '@/persistence/codec/bits'
import { compSignature, normalizeComp } from '@/simulation/chemistry/substances'
import { ensureFluidsMap } from '@/simulation/fluid/properties'
import { getBuildingAt } from '@/world/grid'
import { getTileBaseTemp } from '@/simulation/environment/temperature'
import { validateSeed } from '@/world/seed'
import { isActuator, SIGNAL_LIST } from '@/simulation/fluid/control'
import { saveModules } from '../modules'
import { saveAir } from '../air'
import { SAVE_VERSION } from '../version'
import { encodeEnvelope } from './envelope'
import {
  BTYPE_LIST,
  FLUID_LIST,
  FORM_LIST,
  ITEM_LIST,
  MERGER_LIST,
  MOLD_LIST,
  PERK_LIST,
  RECIPE_INPUTS,
  RECIPE_LIST,
  ROLE_CHAMBER_LIST,
  ROLE_TANK_LIST,
  RULE_LIST,
  SUBSTANCE_LIST,
} from './tables'

// New catalogs cannot be indexed by the frozen PF 1..9 tables. Select
// the named, full-precision snapshot for expanded planar worlds as well.
const additionalIds = new Set([
  ...Object.keys(FLUIDS).filter((k) => !FLUID_LIST.includes(k as FluidId)),
  ...Object.keys(SUBSTANCES).filter((k) => !SUBSTANCE_LIST.includes(k)),
])
// Empty filters, stored solid items and air recipes can mention a new ID
// even in the absence of a drop of liquid. Check what this save uses, not
// what happens to be installed in the catalog at export time.
function needsNamedKeys(value: unknown): boolean {
  if (typeof value === 'string') return additionalIds.has(value)
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some(needsNamedKeys)
  return Object.entries(value).some(([key, v]) => additionalIds.has(key) || needsNamedKeys(v))
}
// Preserve compact, interoperable exports for old single-fluid equipment.
// Quantizing tiny traces, dissolved stocks or relative amounts in a mixture
// can change the next flash or discard a whole component.
function needsExactPhases(...maps: (Amounts | undefined)[]) {
  let liquid: string | undefined
  for (const stock of maps)
    if (stock)
      for (const key in stock) {
        const n = stock[key]!
        if (!(n > 0)) continue
        if (n < 1e-5 || SOLUTIONS[key]) return true
        const id = FLUIDS[key]?.substance
        if (!id || !SUBSTANCES[id]?.liquid) continue
        if (liquid && id !== liquid) return true
        liquid = id
      }
  return false
}
export async function encodeSaveString(game: GameState) {
  game = atLevel(game, 0)
  const exact =
    game.world.space.enabled ||
    game.world.grid.some((row) =>
      row.some(
        (b) =>
          b &&
          ((isContainer(b) && needsExactPhases(b.fluids, b.held, b.frozen)) ||
            (hasIntake(b) && needsExactPhases(b.inFluids)) ||
            (b.type === 'bottler' && needsExactPhases(b.fluids))),
      ),
    )
  const snapshot = exact || additionalIds.size ? serializeGame(game) : undefined
  if (snapshot && (exact || needsNamedKeys(snapshot))) {
    // Body 11 uses stable IDs and shares the validated local snapshot.
    // One byte version tag, then UTF-8 under the existing compressed envelope.
    const json = new TextEncoder().encode(JSON.stringify(snapshot))
    const body = new Uint8Array(1 + json.length)
    body[0] = 11
    body.set(json, 1)
    return encodeEnvelope(body)
  }
  const bw = new BitWriter()
  // Keep starter layouts byte-compatible. Body 2 extends phase inventories and fluid indices.
  const temperatures: [number, number][] = []
  for (const [y, row] of game.world.envTempGrid.entries())
    for (const [x, t] of row.entries()) {
      const delta = Math.round((Math.max(-40, Math.min(1200, t)) - getTileBaseTemp(game, x, y)) * 10)
      if (delta) temperatures.push([y * COLS + x, delta])
    }
  const modules = saveModules(game.world)
  const air = saveAir(game.world) ?? (modules ? { map: game.world.atmosphere.map } : undefined)
  const rules = !!air || game.world.grid.some((row) => row.some(needsProcessState))
  const extentScale = rules ? 1000000 : 1000
  const energy =
    rules ||
    game.world.grid.some((row) =>
      row.some(
        (b) =>
          b?.type === 'cell' ||
          b?.type === 'coal_gen' ||
          (b?.type === 'electrolyzer' && (b.waterInL || b.pendingGas)),
      ),
    )
  const environment =
    energy ||
    temperatures.length > 0 ||
    game.world.media.size > 0 ||
    game.world.grid.some((row) => row.some((b) => b?.type === 'intake' && b.blowMode === 'mixed'))
  const bed =
    environment || game.world.grid.some((row) => row.some((b) => b && isChamber(b) && b.gasifyCoalRem))
  const modes =
    bed ||
    game.world.grid.some((row) =>
      row.some(
        (b) =>
          b &&
          ((isActuator(b) && b.control) ||
            (b.type === 'heat_exchanger' && b.isolated) ||
            (b.type === 'regulator' && b.throttle)),
      ),
    )
  const phases =
    modes ||
    game.world.grid.some((row) =>
      row.some((b) => b && isContainer(b) && (b.frozen || b.held || Object.keys(b.fluids).length)),
    ) ||
    Object.keys(game.economy.deliveredFluids).length > 0
  const fluidBits = phases ? 5 : 4
  bw.writeVarUint(
    modules
      ? 9
      : air
        ? 8
        : rules
          ? 7
          : energy
            ? 6
            : environment
              ? 5
              : bed
                ? 4
                : modes
                  ? 3
                  : phases
                    ? 2
                    : SAVE_VERSION,
  )

  const seedBytes = new TextEncoder().encode(validateSeed(game.world.mapSeed))
  bw.writeBytes(seedBytes)

  bw.writeVarUint(game.economy.coins)
  bw.writeVarUint(game.progress.orderIndex)
  bw.writeVarUint(game.progress.orderProgress)
  bw.write(game.runtime.placeDir & 3, 2)
  bw.write(game.runtime.speedMult === 2 ? 1 : 0, 1)
  bw.write(game.runtime.creativeMode ? 1 : 0, 1)

  const list = []
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (b) list.push({ pos: y * COLS + x, b })
    }
  }

  // Build deduplicated composition palette (compPalette) across all solid entities in the world
  const compPalette: Amounts[] = []
  const compPaletteMap = new Map<string, number>()
  const registerMatComp = (mat: Material | null | undefined): number => {
    if (!mat) return -1
    if (mat.kind === 'package' && Array.isArray(mat.items)) {
      for (const it of mat.items) if (it && it.mat) registerMatComp(it.mat)
      return -1
    }
    if (!mat.comp) return -1
    const norm = normalizeComp(mat.comp)
    const sig = compSignature(norm)
    const known = compPaletteMap.get(sig)
    if (known !== undefined) return known
    const idx = compPalette.length
    compPalette.push(norm)
    compPaletteMap.set(sig, idx)
    return idx
  }
  for (const { b } of list) {
    if ((isBelt(b) || b.type === 'splitter') && b.item && b.item.mat) registerMatComp(b.item.mat)
    else if (b.type === 'storage') {
      for (const it of b.items || []) if (it && typeof it === 'object' && it.mat) registerMatComp(it.mat)
    } else if (b.type === 'merger') {
      for (const sd of ['L', 'C', 'R'])
        if (b.inSlots[sd] && b.inSlots[sd].mat) registerMatComp(b.inSlots[sd].mat)
      for (const q of b.syncQueue || []) if (q && typeof q === 'object' && q.mat) registerMatComp(q.mat)
    } else if (isTankBuilding(b) || isChamber(b)) {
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
  const writeTempCompact = (t: number | undefined) => {
    if (rules) {
      bw.writeVarUint(Math.round(Math.max(0, Math.min(4095, (t ?? AMBIENT_TEMP) + TEMP_ENC_OFFSET)) * 1000))
      return
    }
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
  const writePortFiltersCompact = (b: Building) => {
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
        if (isItemId(k)) {
          bw.write(0, 1)
          bw.writeVarUint(ITEM_LIST.indexOf(k))
        } else if (isFluidId(k)) {
          bw.write(1, 1)
          bw.writeVarUint(FLUID_LIST.indexOf(k))
        } else throw new Error('未知的端口过滤项')
      }
    }
  }
  const writeActiveRuleCompact = (b: Tank | Chamber) => {
    const rIdx = b.activeRuleId ? RULE_LIST.indexOf(b.activeRuleId) + 1 : 0
    bw.writeVarUint(rIdx)
    if (rIdx > 0)
      bw.writeVarUint(Math.max(0, Math.min(extentScale - 1, Math.round((b.progress || 0) * extentScale))))
  }
  const writeFluidBufCompact = (map: Amounts | undefined, scale = 100) => {
    const entries = Object.entries(map || {}).filter(
      (entry): entry is [FluidId, number] => Math.round(entry[1] * scale) > 0 && isFluidId(entry[0]),
    )
    if (entries.length >= 2 ** fluidBits) throw new Error('流体种类超限')
    bw.write(entries.length, fluidBits)
    for (const [k, v] of entries) {
      bw.writeVarUint(FLUID_LIST.indexOf(k))
      bw.writeVarUint(Math.max(0, Math.round(v * scale)))
    }
  }
  const writeFuel = (key: string | null | undefined) => {
    const index = key && isItemId(key) ? ITEM_LIST.indexOf(key) : -1
    if (key && index < 0) throw new Error('未登记燃料')
    bw.writeVarUint(index + 1)
  }
  const writeRemainders = (amounts: Amounts | undefined) => {
    const entries = Object.entries(amounts ?? {}).filter(([, n]) => n > 0)
    bw.writeVarUint(entries.length)
    for (const [key, n] of entries) {
      if (!isItemId(key) || ITEM_LIST.indexOf(key) < 0) throw new Error('未知固体余量')
      bw.writeVarUint(ITEM_LIST.indexOf(key))
      bw.writeVarUint(Math.round(n * 1000000))
    }
  }
  const writeMatCompact = (mat: Material | null | undefined): void => {
    if (!mat) {
      bw.write(0, 2)
      return
    }
    if (mat.kind === 'canister') {
      bw.write(2, 2)
      bw.write(mat.fluidKind === 'gas' ? 1 : 0, 1)
      writeTempCompact(mat.temp)
      writeFluidBufCompact(mat.fluids, modules ? 100000 : 100)
      if (modules) bw.writeVarUint(mat.sealBar === undefined ? 0 : 1 + Math.round(mat.sealBar * 100000))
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
    const pIdx = compPaletteMap.get(compSignature(normalizeComp(mat.comp))) ?? -1
    if (pIdx < 0) throw new Error('存档材质索引缺失')
    const fIdx = Math.max(0, FORM_LIST.indexOf(mat.form || 'gear'))
    bw.write(1, 2)
    bw.writeVarUint(fIdx)
    bw.writeVarUint(pIdx)
    if (modules) bw.write(mat.origin === 'machined' ? 1 : mat.origin === 'cast' ? 2 : 0, 2)
  }

  // V7 uses one encoding for both sides of a reactor. A blocked
  // product queue must not disappear on export or after adding extensions.
  const writeStock = (items: readonly Item[]) => {
    if (items.length > 4096) throw new Error('固体库存超限')
    bw.writeVarUint(items.length)
    for (const item of items) {
      const id = ITEM_LIST.indexOf(item.type)
      if (id < 0) throw new Error('未知物品编号')
      bw.writeVarUint(id)
      writeTempCompact(item.temp)
      writeMatCompact(item.mat)
    }
  }
  bw.writeVarUint(list.length)
  for (const { pos, b } of list) {
    const tIdx = BTYPE_LIST.indexOf(b.type)
    bw.write(pos, 12)
    if (tIdx < 0) throw new Error('不支持的建筑类型')
    bw.write(tIdx, 6)
    bw.write(b.dir & 3, 2)
    if (rules && hasIntake(b)) {
      writeFluidBufCompact(b.inFluids, 100000)
      writeTempCompact(b.inTemp)
      bw.writeVarUint(Math.round((b.inPress ?? 0) * 100000))
      if (hasRotor(b)) bw.writeVarUint(Math.round((b.smoothKW ?? 0) * 1000000))
    }
    if (modes) {
      if (b.type === 'heat_exchanger') bw.write(b.isolated ? 1 : 0, 1)
      if (b.type === 'regulator') bw.write(b.throttle ? 1 : 0, 1)
      if (isActuator(b)) {
        const c = b.control
        bw.write(c ? 1 : 0, 1)
        if (c) {
          bw.write(SIGNAL_LIST.indexOf(c.signal), 2)
          bw.write(c.y * COLS + c.x, 12)
          bw.write(Math.round(c.low * 10) + 2730, 16)
          bw.write(Math.round(c.high * 10) + 2730, 16)
          bw.write(c.above ? 1 : 0, 1)
          bw.write(c.running ? 1 : 0, 1)
        }
      }
    }

    if (isBelt(b) || b.type === 'splitter') {
      const iIdx = b.item ? ITEM_LIST.indexOf(b.item.type) + 1 : 0
      bw.write(iIdx, 4)
      if (iIdx > 0 && b.item) {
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
      const runs: { sig: string; k: ItemId; tVal: number; mObj: Material | null; cnt: number }[] = []
      for (const it of b.items) {
        const k = storageItemKey(it)
        if (ITEM_LIST.indexOf(k) < 0) continue
        const tVal = Math.round(storageItemTemp(it))
        const mObj = typeof it === 'object' && it && it.mat ? it.mat : null
        const sig = `${k}|${tVal}|${mObj?.origin ?? ''}|${mObj ? (mObj.kind ? JSON.stringify(mObj) : mObj.comp ? (mObj.form || 'gear') + ':' + compSignature(mObj.comp) : '') : ''}`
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
      const mIdx = Math.max(0, MERGER_LIST.indexOf(b.mode))
      bw.write(mIdx, 3)
      for (const sd of ['L', 'C', 'R']) {
        const iIdx = b.inSlots[sd] ? ITEM_LIST.indexOf(b.inSlots[sd].type) + 1 : 0
        bw.write(iIdx, 4)
        if (iIdx > 0 && b.inSlots[sd]) {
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
    } else if (isContainer(b)) {
      if (b.type === 'valve') {
        bw.write(b.open ? 1 : 0, 1)
        bw.write(Math.max(0, Math.min(100, Math.round((b.flowRate ?? 1.0) * 100))), 7)
      }
      writeFluidBufCompact(ensureFluidsMap(b), phases ? 100000 : 10)
      if (phases) {
        writeFluidBufCompact(b.frozen, 100000)
        if (!isTankBuilding(b)) writeFluidBufCompact(b.held, 100000)
      }
      if (phases) bw.writeVarUint(Math.round(Math.max(0, b.temp + TEMP_ENC_OFFSET) * 1000))
      else writeTempCompact(b.temp)
      if (isTankBuilding(b)) {
        bw.write(b.ventOpen ? 1 : 0, 1)
        writeStock(b.solids)
        if (rules) writeStock(b.outputQueue)
        bw.write((b.topPortMask || 0) & 15, 4)
        bw.write((b.closedMask || 0) & 15, 4)
        writePortFiltersCompact(b)
        writeActiveRuleCompact(b)
      }
      if (isPipe(b)) {
        bw.write((b.closedMask || 0) & 15, 4)
      }
    } else if (b.type === 'intake') {
      const bmIdx = b.blowMode === 'mixed' ? 3 : b.blowMode === 'env' ? 1 : b.blowMode === 'pipe' ? 2 : 0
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
      writeFluidBufCompact(ensureFluidsMap(b), rules ? 100000 : 10)
    } else if (b.type === 'electrolyzer') {
      bw.write(b.h2OutDir >= 0 ? b.h2OutDir & 3 : 4, 3)
      bw.write(b.o2OutDir >= 0 ? b.o2OutDir & 3 : 4, 3)
      bw.write((b.closedMask || 0) & 15, 4)
      if (energy) {
        bw.writeVarUint(Math.round(b.waterInL * 100000))
        if (rules) {
          bw.writeVarUint(b.biasV === undefined ? 0 : 1 + Math.round(b.biasV * 10))
          const idx = b.feedId && isFluidId(b.feedId) ? FLUID_LIST.indexOf(b.feedId) : -1
          bw.writeVarUint(idx + 1)
          writeFluidBufCompact(b.pendingGas, 10000)
        } else {
          bw.writeVarUint(Math.round((b.pendingGas?.h2 ?? 0) * 10000))
          bw.writeVarUint(Math.round((b.pendingGas?.o2 ?? 0) * 10000))
        }
      }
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
      bw.write(b.splitProducts ? 1 : 0, 1)
      writeFluidBufCompact(b.gasOutBuf, 10000)
      writeFluidBufCompact(b.liqOutBuf, 100000)
      writeFluidBufCompact(b.electrolyte, 100000)
      writeFluidBufCompact(b.gasIn, 10000)
      for (const n of [b.pbRxnProg, b.pbChargeProg, b.ironConsFrac])
        bw.writeVarUint(Math.max(0, Math.min(extentScale - 1, Math.round((n || 0) * extentScale))))
      if (rules) {
        bw.write(b.circuit === 'open' ? 2 : b.circuit === 'grid' ? 1 : 0, 2)
        bw.writeVarUint(b.biasV === undefined ? 0 : 1 + Math.round(b.biasV * 10))
        writeRemainders(b.electrodeWear)
      }
    } else if (b.type === 'tank_ext') {
      const mrIdx = Math.max(0, ROLE_TANK_LIST.indexOf(b.modRole || 'cap'))
      bw.write(mrIdx, 2)
      bw.write((b.topPortMask || 0) & 15, 4)
      bw.write((b.closedMask || 0) & 15, 4)
      writePortFiltersCompact(b)
    } else if (b.type === 'chamber_ext') {
      const mrIdx = Math.max(0, ROLE_CHAMBER_LIST.indexOf(b.modRole || 'port'))
      bw.write(mrIdx, 2)
      bw.write((b.closedMask || 0) & 15, 4)
      bw.write(getChamberSolidOutMask(b), 4)
      bw.write(getChamberGasOutMask(b), 4)
      bw.write(getChamberFuelInMask(b), 4)
      writePortFiltersCompact(b)
    } else if (b.type === 'coal_gen') {
      bw.write(b.burning ? 1 : 0, 1)
      bw.write(Math.min(3, b.fuelQueue.length), 2)
      writeTempCompact(b.temp)
      bw.writeVarUint(Math.round(b.burnTimer * 10000))
      if (rules) {
        writeFuel(b.activeFuelId)
        for (const fuel of b.fuelQueue.slice(0, 3)) writeFuel(fuel)
      }
    } else if (b.type === 'miner') {
      bw.write(b.outputItem ? 1 : 0, 1)
    } else if (isChamber(b)) {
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
      if (bed) bw.writeVarUint(Math.round((b.gasifyCoalRem ?? 0) * 1000000))
      if (rules) writeStock(b.solids)
      else {
        const sList = b.solids
        bw.write(sList.length, 4)
        for (const s of sList) {
          bw.write(ITEM_LIST.indexOf(s.type), 4)
          writeTempCompact(s.temp)
          writeMatCompact(s.mat)
        }
      }
      const fList = (b.fuelBuf || []).slice(0, 15).filter((s) => ITEM_LIST.indexOf(s.type) >= 0)
      bw.write(fList.length, 4)
      for (const s of fList) bw.write(ITEM_LIST.indexOf(s.type), 4)
      if (rules) {
        writeFuel(b.activeFuelId)
        bw.writeVarUint(Math.round(b.burnTimer * 1000000))
        writeFluidBufCompact(b.liquidFeed, 100000)
        writeRemainders(b.surfaceStock)
      }
      const scale = rules ? 100000 : 100
      bw.writeVarUint(Math.max(0, Math.round((b.waterInL || 0) * scale)))
      bw.writeVarUint(Math.max(0, Math.round((b.ch3ohInL || 0) * scale)))
      bw.write(getChamberSolidOutMask(b), 4)
      bw.write(getChamberGasOutMask(b), 4)
      bw.write(getChamberFuelInMask(b), 4)
      writePortFiltersCompact(b)
      writeActiveRuleCompact(b)
      writeFluidBufCompact(b.gasesIn, scale)
      writeFluidBufCompact(b.gasOutBuf, scale)
      writeFluidBufCompact(b.liqOutBuf, scale)
      if (rules) writeStock(b.outputQueue)
      else {
        const oqList = b.outputQueue
        bw.write(oqList.length, 4)
        for (const s of oqList) {
          bw.writeVarUint(ITEM_LIST.indexOf(s.type))
          writeTempCompact(typeof s.temp === 'number' ? s.temp : b.chamberTemp)
          writeMatCompact(s.mat)
        }
      }
    } else if (b.type === 'caster') {
      const mdIdx = Math.max(0, MOLD_LIST.indexOf(b.mold || 'gear'))
      bw.write(mdIdx, 3)
      writeTempCompact(b.temp)
      writeFluidBufCompact(b.inFluids, rules ? 100000 : 10)
      writeTempCompact(b.inTemp)
      bw.write(b.crafting && b.activeMat ? 1 : 0, 1)
      if (b.crafting && b.activeMat) {
        writeMatCompact(b.activeMat)
        writeTempCompact(b.castTemp)
        if (rules) bw.writeVarUint(Math.round((b.solidFraction ?? 0) * extentScale))
        bw.writeVarUint(Math.max(0, Math.min(extentScale, Math.round((b.progress || 0) * extentScale))))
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
      const inputs = RECIPE_INPUTS[b.recipe]
      if (!inputs) throw new Error('未知组装配方')
      for (const k of inputs) {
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
      writeFluidBufCompact(ensureFluidsMap(b), rules ? 100000 : 100)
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
    (entry): entry is [ItemId, number] => entry[1] > 0 && isItemId(entry[0]),
  )
  bw.write(Math.min(15, delivEntries.length), 4)
  for (const [k, v] of delivEntries.slice(0, 15)) {
    bw.write(ITEM_LIST.indexOf(k), 4)
    bw.writeVarUint(v)
  }
  const delivFluidEntries = Object.entries(game.economy.deliveredFluids || {}).filter(
    (entry): entry is [FluidId, number] => entry[1] > 0.05 && isFluidId(entry[0]),
  )
  bw.write(delivFluidEntries.length, fluidBits)
  for (const [k, v] of delivFluidEntries) {
    bw.write(FLUID_LIST.indexOf(k), fluidBits)
    bw.writeVarUint(Math.round(v * 10))
  }
  bw.writeVarUint(game.progress.stageIndex)
  const stProgEntries = Object.entries(game.progress.stageProg || {}).filter(
    ([, v]) => typeof v === 'number' && v > 0,
  )
  bw.writeVarUint(stProgEntries.length)
  for (const [pk, pv] of stProgEntries) {
    const kb = new TextEncoder().encode(pk)
    bw.writeBytes(kb)
    bw.writeVarUint(Math.round(pv * 10))
  }
  bw.writeVarUint(game.progress.activePerks.length)
  for (const pid of game.progress.activePerks) {
    const pIdx = PERK_LIST.indexOf(pid)
    bw.writeVarUint(pIdx >= 0 ? pIdx : 0)
  }

  if (environment) {
    bw.writeVarUint(temperatures.length)
    // Consecutive deviations near shorelines often fit in a few bits.
    let previous = -1
    for (const [index, delta] of temperatures) {
      bw.writeVarUint(index - previous - 1)
      bw.writeVarUint(delta < 0 ? -2 * delta - 1 : 2 * delta)
      previous = index
    }
    bw.writeVarUint(Math.round(game.world.mixingTime * 1000000))
    if (air) bw.writeBytes(new TextEncoder().encode(JSON.stringify(air)))
    bw.writeVarUint(game.world.media.size)
    for (const [id, p] of game.world.media) {
      bw.writeVarUint(id)
      if (air) {
        bw.write(p.amountSL === undefined ? 0 : 1, 1)
        if (p.amountSL !== undefined) {
          bw.writeFloat(p.amountSL)
          bw.writeFloat(p.tempC ?? 25)
        }
        bw.writeVarUint(Object.keys(p.fractions).length)
        for (const [k, v] of Object.entries(p.fractions)) {
          if (!isFluidId(k) || !FLUID_LIST.includes(k)) throw new Error('环境组分未登记')
          bw.writeVarUint(FLUID_LIST.indexOf(k))
          bw.writeFloat(v)
        }
      } else {
        bw.writeVarUint(Math.round(((p.excess ?? 0) + 1240) * 100))
        writeFluidBufCompact(p.fractions, 1000000)
      }
    }
  }
  if (modules) bw.writeBytes(new TextEncoder().encode(JSON.stringify(modules)))
  return encodeEnvelope(bw.finish())
}
