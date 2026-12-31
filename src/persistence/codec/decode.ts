import { checkChemistry, notifyChemistry } from '../reactionUpgrade'
import { fuelFor } from '@/simulation/chemistry/combustion'
import { direction } from '@/core/directions'
import { syncLegacyChamberDirs } from '@/buildings/chambers'
import { createLegacyBuilding } from '@/buildings/factory'
import { chargeStage, splitStage } from '@/data/electrochem'
import { hasRotor, restoreBurn, restoreSplitFeed } from '../process'
import { hasIntake, isBelt, isChamber, isContainer, isPipe, isTankBuilding } from '@/buildings/guards'
import { requiredAt } from '@/core/collections'
import type { Building, Chamber, Located, Tank } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts, Material } from '@/core/types/material'
import {
  AMBIENT_TEMP,
  COLS,
  INTAKE_BASE_RPM,
  INTAKE_MAX_RPM,
  INTAKE_MIN_RPM,
  PACKER_MAX_ITEMS,
  ROWS,
  SMELTER_MAX_TEMP_C,
  STORAGE_CAP,
} from '@/data/balance'
import { restoreJson } from '../json/restore'
import { occupiedLevels } from '@/world/space/levels'
import { BitReader } from '@/persistence/codec/bits'
import { saveGame, upgradeTerrain } from '@/persistence/local'
import { ensureFreeContracts } from '@/progression/contracts'
import { getOrderSpec } from '@/progression/stages'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { normalizeComp } from '@/simulation/chemistry/substances'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { getObstacle, getOre, inBounds, isHub, makeEmptyGrid } from '@/world/grid'
import { originalAtmosphere, AREA, UPPER_AIR } from '@/data/atmosphere'
import { restoreModules } from '../modules'
import { restoreAir } from '../air'
import { restoreParcel } from '../media'
import { generateMapFromSeed } from '@/world/map'
import { isActuator, SIGNAL_LIST, validControl } from '@/simulation/fluid/control'
import { SAVE_VERSION } from '../version'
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

import { hashSeed, mulberry32 } from '@/core/random'
import { createGame } from '@/core/state'
import { MAIN_STAGES } from '@/data/stages'
import { setBuildingAt } from '@/world/grid'
import { MAX_SEED_BYTES, validateSeed } from '@/world/seed'
import { applyCandidate } from '../apply'
import { decodeEnvelope } from './envelope'

export async function decodeAndApplySaveString(game: GameState, rawInput: string, playable = false) {
  const body = await decodeEnvelope(rawInput)
  const { candidate, count } = decodeBody(body)
  if (playable) checkChemistry(game, candidate, rawInput)
  if (playable) upgradeTerrain(game, candidate, rawInput)
  // Spatial imports may be substantially larger than old saves. Reserve
  // storage for the full validated candidate before changing the live state.
  const spatial =
    !!game.storage && (game.world.space.enabled || candidate.world.space.enabled || body[0] === 11)
  if (
    spatial &&
    (game.runtime.saveStatus === 'protected' || !saveGame({ ...candidate, storage: game.storage }))
  )
    throw Error('本地空间不足或原档受保护，已保留当前工厂')
  applyCandidate(game, candidate)
  if (playable) notifyChemistry(game)
  const saved = spatial || saveGame(game, false, true)
  game.emit({ type: 'hud' })
  game.emit({ type: 'restored' })
  return { version: SAVE_VERSION, seed: candidate.world.mapSeed, count, saved }
}

export function decodeBody(body: Uint8Array) {
  const br = new BitReader(body)
  const bodyVersion = br.readVarUint()
  if (bodyVersion === 10 || bodyVersion === 11) {
    const candidate = restoreJson(new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(1)))
    if (bodyVersion === 10 && !candidate.world.space.enabled) throw new Error('空间数据缺失')
    let count = 0
    for (const w of occupiedLevels(candidate.world))
      for (const row of w.grid) for (const b of row) if (b) count++
    return { candidate, count }
  }
  const modules = bodyVersion === 9
  const air = modules || bodyVersion === 8
  const rules = air || bodyVersion === 7
  const extentScale = rules ? 1000000 : 1000
  const energy = rules || bodyVersion === 6
  const environment = energy || bodyVersion === 5
  const bed = environment || bodyVersion === 4
  const modes = bed || bodyVersion === 3
  const phases = modes || bodyVersion === 2
  const fluidBits = phases ? 5 : 4
  if (!phases && bodyVersion !== SAVE_VERSION) throw new Error('存档码格式无法识别，请确认存档码有效')
  const decodedSeed = validateSeed(br.readText(MAX_SEED_BYTES) || 'F-2026')
  const game = createGame({ random: mulberry32(hashSeed(decodedSeed)) })
  const decodedCoins = br.readVarUint()
  const decodedOrderIndex = br.readVarUint()
  const decodedOrderProgress = br.readVarUint()
  const decodedPlaceDir = direction(br.read(2))
  const decodedSpeed = br.read(1) === 1 ? 2 : 1
  const decodedCreative = br.read(1) === 1

  // Read deduplicated compPalette
  const palLen = br.readVarUint(COLS * ROWS * 256)
  const compPalette: Amounts[] = []
  for (let i = 0; i < palLen; i++) {
    const eLen = br.readVarUint(SUBSTANCE_LIST.length)
    const comp: Amounts = {}
    for (let j = 0; j < eLen; j++) {
      const sIdx = br.readVarUint()
      const pct = br.read(7)
      const sid = requiredAt(SUBSTANCE_LIST, sIdx)
      if (pct === 0 || pct > 100 || Object.hasOwn(comp, sid)) throw new Error('存档物质配比无效')
      comp[sid] = pct / 100
    }
    compPalette.push(normalizeComp(comp))
  }

  const TEMP_ENC_OFFSET = 274
  const readTempCompact = () =>
    rules
      ? (br.readVarUint(4095000) - TEMP_ENC_OFFSET * 1000) / 1000
      : br.read(1) === 1
        ? br.read(12) - TEMP_ENC_OFFSET
        : AMBIENT_TEMP
  const readPortFiltersCompact = (b: Building) => {
    const mask = br.read(4)
    b.portFilters = {}
    for (let d = 0; d < 4; d++) {
      if ((mask & (1 << d)) === 0) continue
      const cnt = br.readVarUint(FLUID_LIST.length + ITEM_LIST.length)
      const arr = []
      for (let j = 0; j < cnt; j++) {
        const isF = br.read(1)
        const idx = br.readVarUint()
        const k = requiredAt(isF ? FLUID_LIST : ITEM_LIST, idx)
        arr.push(k)
      }
      if (arr.length > 0) b.portFilters[d] = arr
    }
  }
  const readActiveRuleCompact = (b: Tank | Chamber) => {
    const rIdx = br.readVarUint()
    if (rIdx > 0) {
      b.activeRuleId = requiredAt(RULE_LIST, rIdx - 1)
      b.lastRuleId = b.activeRuleId
      b.progress = Math.min(1 - 1 / extentScale, br.readVarUint() / extentScale)
    }
  }
  const readFluidBufCompact = (scale = 100) => {
    const out: Amounts = {}
    const n = br.read(fluidBits)
    for (let i = 0; i < n; i++) {
      const fk = requiredAt(FLUID_LIST, br.readVarUint())
      const val = br.readVarUint() / scale
      if (fk && val > 0) out[fk] = val
    }
    return out
  }
  const readFuel = () => {
    const index = br.readVarUint(ITEM_LIST.length)
    if (!index) return undefined
    const key = requiredAt(ITEM_LIST, index - 1)
    if (!fuelFor(key)) throw new Error('未知燃料')
    return key
  }
  const readRemainders = () => {
    const amounts: Amounts = {}
    const length = br.readVarUint(ITEM_LIST.length)
    for (let i = 0; i < length; i++) {
      const id = requiredAt(ITEM_LIST, br.readVarUint())
      if (Object.hasOwn(amounts, id)) throw new Error('固体余量重复')
      amounts[id] = br.readVarUint(1000000) / 1000000
    }
    return length ? amounts : undefined
  }
  const readBias = (max: number) => {
    const volts = br.readVarUint(1 + Math.round(max * 10))
    return volts ? (volts - 1) / 10 : undefined
  }
  const readMatCompact = (depth = 0): Material | null => {
    const tag = br.read(2)
    if (tag === 0) return null
    if (tag === 2) {
      const fluidKind = br.read(1) === 1 ? 'gas' : 'liquid'
      const cTemp = readTempCompact()
      const fluids = readFluidBufCompact(modules ? 100000 : 100)
      const bar = modules ? br.readVarUint(50000001) : 0
      return {
        kind: 'canister',
        fluidKind,
        fluids,
        temp: cTemp,
        sealBar: bar ? (bar - 1) / 100000 : undefined,
      }
    }
    if (tag === 3) {
      if (depth > 0) throw new Error('货包不可嵌套')
      const n = br.readVarUint(PACKER_MAX_ITEMS)
      const items = []
      for (let i = 0; i < n; i++) {
        const iKey = requiredAt(ITEM_LIST, br.read(4))
        const iTemp = readTempCompact()
        const iMat = readMatCompact(depth + 1)
        items.push({ type: iKey, temp: iTemp, mat: iMat })
      }
      return { kind: 'package', items }
    }
    const fIdx = br.readVarUint()
    const pIdx = br.readVarUint()
    const form = requiredAt(FORM_LIST, fIdx)
    const comp = requiredAt(compPalette, pIdx)
    const material = evalSolidEntity({ form, comp })
    if (modules) {
      const origin = br.read(2)
      if (origin) material.origin = requiredAt(['machined', 'cast'] as const, origin - 1)
    }
    return material
  }

  const readStock = (length = br.readVarUint(4096), shortId = false) =>
    Array.from({ length }, () => ({
      type: requiredAt(ITEM_LIST, shortId ? br.read(4) : br.readVarUint()),
      temp: readTempCompact(),
      mat: readMatCompact(),
    }))
  const bCount = br.readVarUint()
  if (bCount > COLS * ROWS) throw new Error('建筑数量异常')

  const parsedBuildings: Located[] = []
  const occupied = new Set<number>()
  for (let i = 0; i < bCount; i++) {
    const pos = br.read(12)
    const tIdx = br.read(6)
    const dir = br.read(2)
    const type = BTYPE_LIST[tIdx]
    if (!type || pos >= COLS * ROWS) throw new Error('建筑数据损坏')
    if (occupied.has(pos)) throw new Error('重复建筑坐标')
    occupied.add(pos)
    const x = pos % COLS
    const y = Math.floor(pos / COLS)
    const b = createLegacyBuilding(type, dir)
    if (rules && hasIntake(b)) {
      const feed = readFluidBufCompact(100000)
      const temp = readTempCompact()
      const pressure = br.readVarUint() / 100000
      if (Object.keys(feed).length) {
        b.inFluids = feed
        b.inTemp = temp
        b.inPress = pressure
      }
      if (hasRotor(b)) b.smoothKW = br.readVarUint() / 1000000
    }
    if (modes) {
      if (b.type === 'heat_exchanger') b.isolated = br.read(1) === 1
      if (b.type === 'regulator') b.throttle = br.read(1) === 1
      if (isActuator(b) && br.read(1)) {
        const signal = requiredAt(SIGNAL_LIST, br.read(2))
        const sensor = br.read(12)
        b.control = {
          signal,
          x: sensor % COLS,
          y: Math.floor(sensor / COLS),
          low: (br.read(16) - 2730) / 10,
          high: (br.read(16) - 2730) / 10,
          above: br.read(1) === 1,
          running: br.read(1) === 1,
        }
        if (sensor >= COLS * ROWS || !validControl(b.control)) throw new Error('自动控制参数无效')
      }
    }

    if (isBelt(b) || b.type === 'splitter') {
      const iIdx = br.read(4)
      if (iIdx > 0) {
        const iTemp = readTempCompact()
        const iMat = readMatCompact()
        const iMeltProg = br.read(1) === 1 ? br.read(7) / 100 : 0
        b.item = {
          type: requiredAt(ITEM_LIST, iIdx - 1),
          temp: iTemp,
          mat: iMat,
          meltProg: iMeltProg,
          progress: 0.5,
          fromDir: (dir + 2) % 4,
          moved: false,
        }
      }
      if (b.type === 'splitter') b.rr = br.read(2) % 3
    } else if (b.type === 'storage') {
      b.outPaused = br.read(1) === 1
      b.outMask = br.read(4)
      b.closedMask = br.read(4)
      const runCount = br.readVarUint(STORAGE_CAP)
      for (let r = 0; r < runCount; r++) {
        const iKey = requiredAt(ITEM_LIST, br.read(4))
        const cnt = br.readVarUint(STORAGE_CAP - b.items.length)
        const tVal = readTempCompact()
        const mObj = readMatCompact()
        if (iKey) {
          for (let k = 0; k < cnt && b.items.length < STORAGE_CAP; k++) {
            b.items.push({ type: iKey, temp: tVal, mat: mObj })
          }
        }
      }
      readPortFiltersCompact(b)
    } else if (b.type === 'merger') {
      const mIdx = br.read(3)
      b.mode = requiredAt(MERGER_LIST, mIdx)
      for (const sd of ['L', 'C', 'R']) {
        const iIdx = br.read(4)
        if (iIdx > 0) {
          const iTemp = readTempCompact()
          const iMat = readMatCompact()
          b.inSlots[sd] = { type: requiredAt(ITEM_LIST, iIdx - 1), temp: iTemp, mat: iMat }
        }
      }
      const qLen = br.read(3)
      for (let q = 0; q < qLen; q++) {
        const iIdx = br.read(4)
        const qTemp = readTempCompact()
        const qMat = readMatCompact()
        if (iIdx > 0) b.syncQueue.push({ type: requiredAt(ITEM_LIST, iIdx - 1), temp: qTemp, mat: qMat })
      }
    } else if (isContainer(b)) {
      if (b.type === 'valve') {
        b.open = br.read(1) === 1
        b.flowRate = Math.max(0, Math.min(1, br.read(7) / 100))
      }
      b.fluids = readFluidBufCompact(phases ? 100000 : 10)
      if (phases) {
        const frozen = readFluidBufCompact(100000)
        if (Object.keys(frozen).length) b.frozen = frozen
        if (!isTankBuilding(b)) {
          const held = readFluidBufCompact(100000)
          if (Object.keys(held).length) b.held = held
        }
      }
      b.temp = phases ? (br.readVarUint(4096000) - TEMP_ENC_OFFSET * 1000) / 1000 : readTempCompact()
      syncLegacyFluidFields(b)
      if (isTankBuilding(b)) {
        b.ventOpen = br.read(1) === 1
        b.solids = readStock(br.readVarUint(rules ? 4096 : 256))
        if (rules) b.outputQueue = readStock()
        b.topPortMask = br.read(4)
        b.closedMask = br.read(4)
        readPortFiltersCompact(b)
        readActiveRuleCompact(b)
      }
      if (isPipe(b)) {
        b.closedMask = br.read(4)
      }
    } else if (b.type === 'intake') {
      const bmIdx = br.read(2)
      b.blowMode = environment && bmIdx === 3 ? 'mixed' : bmIdx === 1 ? 'env' : bmIdx === 2 ? 'pipe' : 'auto'
      b.targetRpm = Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, br.readVarUint()))
      b.speedMult = b.targetRpm / INTAKE_BASE_RPM
    } else if (b.type === 'gas_sep') {
      b.outMask = br.read(4)
      b.closedMask = br.read(4)
      readPortFiltersCompact(b)
    } else if (b.type === 'heat_pipe') {
      b.closedMask = br.read(4)
      b.temp = readTempCompact()
    } else if (b.type === 'heat_exchanger') {
      b.temp = readTempCompact()
      b.closedMask = br.read(4)
      b.fluidClosedMask = br.read(4)
      b.fluids = readFluidBufCompact(rules ? 100000 : 10)
      syncLegacyFluidFields(b)
    } else if (b.type === 'electrolyzer') {
      const ho = br.read(3)
      const oo = br.read(3)
      b.h2OutDir = ho < 4 ? ho : -1
      b.o2OutDir = oo < 4 ? oo : -1
      b.closedMask = br.read(4)
      if (energy) {
        b.waterInL = br.readVarUint(300000) / 100000
        if (rules) {
          b.biasV = readBias(splitStage.volts)
          const idx = br.readVarUint(FLUID_LIST.length)
          restoreSplitFeed(b, idx ? requiredAt(FLUID_LIST, idx - 1) : undefined, readFluidBufCompact(10000))
        } else {
          const h2 = br.readVarUint(41000000) / 10000,
            o2 = br.readVarUint(20500000) / 10000
          if (h2 || o2) b.pendingGas = { h2, o2 }
        }
      }
    } else if (b.type === 'cell') {
      b.closedMask = br.read(4)
      const cmIdx = br.read(2)
      b.cellMode = cmIdx === 1 ? 'discharge' : cmIdx === 2 ? 'charge' : 'auto'
      b.temp = readTempCompact()
      const anL = br.read(4)
      b.anode = []
      for (let k = 0; k < anL; k++) {
        const ik = requiredAt(ITEM_LIST, br.read(4))
        if (ik) b.anode.push({ type: ik, temp: b.temp })
      }
      const caL = br.read(4)
      b.cathode = []
      for (let k = 0; k < caL; k++) {
        const ik = requiredAt(ITEM_LIST, br.read(4))
        if (ik) b.cathode.push({ type: ik, temp: b.temp })
      }
      if (energy) {
        b.splitProducts = br.read(1) === 1
        b.gasOutBuf = readFluidBufCompact(10000)
        b.liqOutBuf = readFluidBufCompact(100000)
      }
      b.electrolyte = readFluidBufCompact(energy ? 100000 : 100)
      b.gasIn = readFluidBufCompact(energy ? 10000 : 1)
      b.pbRxnProg = Math.min(1 - 1 / extentScale, br.readVarUint() / extentScale)
      b.pbChargeProg = Math.min(1 - 1 / extentScale, br.readVarUint() / extentScale)
      b.ironConsFrac = Math.min(1 - 1 / extentScale, br.readVarUint() / extentScale)
      if (rules) {
        b.circuit = requiredAt(['rated', 'grid', 'open'] as const, br.read(2))
        b.biasV = readBias(chargeStage.volts)
        b.electrodeWear = readRemainders()
      }
    } else if (b.type === 'tank_ext') {
      const mrIdx = br.read(2)
      b.modRole = requiredAt(ROLE_TANK_LIST, mrIdx)
      b.topPortMask = br.read(4)
      b.closedMask = br.read(4)
      readPortFiltersCompact(b)
    } else if (b.type === 'chamber_ext') {
      const mrIdx = br.read(2)
      b.modRole = requiredAt(ROLE_CHAMBER_LIST, mrIdx)
      b.closedMask = br.read(4)
      b.solidOutMask = br.read(4)
      b.gasOutMask = br.read(4)
      b.fuelInMask = br.read(4)
      readPortFiltersCompact(b)
      syncLegacyChamberDirs(b)
    } else if (b.type === 'placeholder') {
      // Retired compact slot. These records have no length prefix. Skip
      // their versioned payload so the following record stays aligned.
      br.read(1)
      const count = br.read(2)
      if (energy) {
        readTempCompact()
        br.readVarUint()
        if (rules) for (let j = 0; j <= count; j++) br.readVarUint(ITEM_LIST.length)
      }
    } else if (b.type === 'miner') {
      b._hasOut = br.read(1) === 1
    } else if (isChamber(b)) {
      b.closedMask = br.read(4)
      b.burnEnabled = br.read(1) === 1
      b.targetTempC = Math.min(SMELTER_MAX_TEMP_C, br.readVarUint())
      b.backPressBar = br.readVarUint() / 10
      b.chamberTemp = readTempCompact()
      if (bed) b.gasifyCoalRem = br.readVarUint(1000000) / 1000000
      b.solids = rules ? readStock() : readStock(br.read(4), true)
      const fLen = br.read(4)
      b.fuelBuf = []
      for (let f = 0; f < fLen; f++) {
        const fKey = requiredAt(ITEM_LIST, br.read(4))
        if (fKey) b.fuelBuf.push({ type: fKey, temp: AMBIENT_TEMP })
      }
      if (rules) {
        restoreBurn(b, readFuel(), br.readVarUint() / 1000000)
        const liquid = readFluidBufCompact(100000)
        if (Object.keys(liquid).length) b.liquidFeed = liquid
        b.surfaceStock = readRemainders()
      }
      const scale = rules ? 100000 : 100
      b.waterInL = br.readVarUint() / scale
      b.ch3ohInL = br.readVarUint() / scale
      b.solidOutMask = br.read(4)
      b.gasOutMask = br.read(4)
      b.fuelInMask = br.read(4)
      readPortFiltersCompact(b)
      syncLegacyChamberDirs(b)
      readActiveRuleCompact(b)
      b.gasesIn = readFluidBufCompact(scale)
      b.gasOutBuf = readFluidBufCompact(scale)
      b.liqOutBuf = readFluidBufCompact(scale)
      b.outputQueue = rules ? readStock() : readStock(br.read(4))
    } else if (b.type === 'caster') {
      const mdIdx = br.read(3)
      b.mold = requiredAt(MOLD_LIST, mdIdx)
      b.temp = readTempCompact()
      b.inFluids = readFluidBufCompact(rules ? 100000 : 10)
      b.inTemp = readTempCompact()
      if (br.read(1) === 1) {
        b.crafting = true
        b.activeMat = readMatCompact()
        b.castTemp = readTempCompact()
        b.solidFraction = rules ? br.readVarUint(extentScale) / extentScale : 0
        b.progress = Math.min(1, br.readVarUint() / extentScale)
      }
      const oIdx = br.read(4)
      if (oIdx > 0) {
        b.outputItem = requiredAt(ITEM_LIST, oIdx - 1)
        b.outputTemp = readTempCompact()
        b.outputMat = readMatCompact()
      }
    } else if (b.type === 'assembler') {
      const rIdx = br.read(2)
      b.recipe = requiredAt(RECIPE_LIST, rIdx)
      b.crafting = br.read(1) === 1
      const hasOut = br.read(1) === 1
      b.outputItem = hasOut ? b.recipe : null
      const inputs = RECIPE_INPUTS[b.recipe]
      if (!inputs) throw new Error('未知组装配方')
      for (const k of inputs) {
        const cnt = br.read(2)
        if (cnt > 0) b.buffer[k] = cnt
      }
    } else if (b.type === 'packer') {
      b.mode = br.read(1) === 1 ? 'unpack' : 'pack'
      b.packPolicy = br.read(1) === 1 ? 'timer' : 'count'
      b.packIntervalSec = Math.max(0.5, br.readVarUint() / 2)
      b.packTargetCount = Math.max(1, Math.min(PACKER_MAX_ITEMS, br.read(4) + 1))
      b.packTimer = br.readVarUint() / 10
      const bfN = br.readVarUint(PACKER_MAX_ITEMS)
      for (let j = 0; j < bfN; j++) {
        const iKey = requiredAt(ITEM_LIST, br.read(4))
        const iTemp = readTempCompact()
        const iMat = readMatCompact()
        if (iKey) b.buf.push({ type: iKey, temp: iTemp, mat: iMat, meltProg: 0 })
      }
      const oqN = br.readVarUint(PACKER_MAX_ITEMS)
      for (let j = 0; j < oqN; j++) {
        const iKey = requiredAt(ITEM_LIST, br.read(4))
        const iTemp = readTempCompact()
        const iMat = readMatCompact()
        if (iKey) b.outQueue.push({ type: iKey, temp: iTemp, mat: iMat, meltProg: 0 })
      }
    } else if (b.type === 'bottler') {
      b.mode = br.read(1) === 1 ? 'empty' : 'fill'
      b.temp = readTempCompact()
      b.fluids = readFluidBufCompact(rules ? 100000 : 100)
      syncLegacyFluidFields(b)
      const oqN = br.readVarUint(4)
      for (let j = 0; j < oqN; j++) {
        const iKey = requiredAt(ITEM_LIST, br.read(4))
        const iTemp = readTempCompact()
        const iMat = readMatCompact()
        if (iKey) b.outQueue.push({ type: iKey, temp: iTemp, mat: iMat, meltProg: 0 })
      }
    }
    if (b.type === 'heat_exchanger' && b.isolated && b.volL > 0) throw new Error('双流路换热器存在残留流体')
    parsedBuildings.push({ x, y, b })
  }

  // The candidate has no event or storage subscribers. Read the tail before committing it.
  generateMapFromSeed(game, decodedSeed, originalAtmosphere())
  game.world.grid = makeEmptyGrid()
  for (const { x, y, b } of parsedBuildings) {
    if (
      inBounds(x, y) &&
      !isHub(game, x, y) &&
      (!getObstacle(game, x, y) || (b.type === 'pump' && getObstacle(game, x, y) === 'water'))
    ) {
      if (b.type === 'miner' && b._hasOut) {
        const ore = getOre(game, x, y)
        if (ore) b.outputItem = ore
        delete b._hasOut
      }
      setBuildingAt(game, x, y, b)
    }
  }
  game.economy.coins = decodedCoins
  game.progress.orderIndex = decodedOrderIndex
  game.progress.orderProgress = decodedOrderProgress
  game.progress.currentOrder = getOrderSpec(game.progress.orderIndex)
  const decodedDelivered: Amounts = {}
  const dCnt = br.read(4)
  for (let i = 0; i < dCnt; i++) {
    const iIdx = br.read(4)
    const cnt = br.readVarUint()
    if (cnt > 0) decodedDelivered[requiredAt(ITEM_LIST, iIdx)] = cnt
  }
  const decodedDeliveredFluids: Amounts = {}
  const dfCnt = br.read(fluidBits)
  for (let i = 0; i < dfCnt; i++) {
    const fIdx = br.read(fluidBits)
    const volX10 = br.readVarUint()
    if (volX10 > 0) decodedDeliveredFluids[requiredAt(FLUID_LIST, fIdx)] = volX10 / 10
  }
  game.runtime.placeDir = decodedPlaceDir
  game.runtime.speedMult = decodedSpeed
  game.runtime.creativeMode = decodedCreative
  game.economy.deliveredCounts = decodedDelivered
  game.economy.deliveredFluids = decodedDeliveredFluids
  game.economy.hubFluidCoinFrac = 0
  game.progress.stageIndex = br.readVarUint()
  const spCnt = br.readVarUint(4096)
  game.progress.stageProg = {}
  for (let i = 0; i < spCnt; i++) {
    const pk = br.readText(128)
    if (!/^[a-zA-Z0-9_-]+$/.test(pk) || pk in game.progress.stageProg) throw new Error('存档进度键无效')
    game.progress.stageProg[pk] = br.readVarUint() / 10
  }
  const pkCnt = br.readVarUint(PERK_LIST.length)
  for (let i = 0; i < pkCnt; i++) {
    const id = requiredAt(PERK_LIST, br.readVarUint())
    if (!game.progress.activePerks.includes(id)) game.progress.activePerks.push(id)
  }
  if (environment) {
    const temperatures = br.readVarUint(COLS * ROWS)
    let index = -1
    for (let i = 0; i < temperatures; i++) {
      index += 1 + br.readVarUint(COLS * ROWS - index - 2)
      const row = requiredAt(game.world.envTempGrid, Math.floor(index / COLS))
      const code = br.readVarUint(24800)
      const value = requiredAt(row, index % COLS) + (code % 2 ? -(code + 1) : code) / 20
      if (value < -40 || value > 1200) throw new Error('环境温度无效')
      row[index % COLS] = value
    }
    game.world.mixingTime = br.readVarUint(200000) / 1000000
    if (air) restoreAir(game, JSON.parse(br.readText(4 * 1024 * 1024)))
    const max = (1 + game.world.atmosphere.map.layers) * AREA
    const count = br.readVarUint(max)
    for (let i = 0; i < count; i++) {
      const id = br.readVarUint(max - 1)
      if (!air) {
        const excess = br.readVarUint(248000) / 100 - 1240
        restoreParcel(game, id, { excess, fractions: readFluidBufCompact(1000000) })
        continue
      }
      const gas = !!br.read(1)
      if (gas !== (id < AREA || id >= UPPER_AIR)) throw new Error('环境介质层无效')
      const amountSL = gas ? br.readFloat() : undefined
      const tempC = gas ? br.readFloat() : undefined
      const n = br.readVarUint(FLUID_LIST.length)
      const fractions: Amounts = {}
      for (let k = 0; k < n; k++) {
        const key = requiredAt(FLUID_LIST, br.readVarUint(FLUID_LIST.length - 1))
        if (key in fractions) throw new Error('环境组分重复')
        fractions[key] = br.readFloat()
      }
      restoreParcel(game, id, { amountSL, tempC, excess: 0, fractions })
    }
  }
  if (modules) restoreModules(game, JSON.parse(br.readText(4 * 1024 * 1024)))
  br.finish()
  if (game.progress.stageIndex >= MAIN_STAGES.length) ensureFreeContracts(game)
  return { candidate: game, count: parsedBuildings.length }
}
