import {
  AMBIENT_TEMP,
  CAST_MOLDS,
  CHAMBER_MOD_ROLES,
  COLS,
  GAME_VERSION,
  INTAKE_BASE_RPM,
  INTAKE_MAX_RPM,
  INTAKE_MIN_RPM,
  PACKER_MAX_ITEMS,
  ROWS,
  SMELTER_MAX_TEMP_C,
  STORAGE_CAP,
  TANK_MOD_ROLES,
} from '@/data/balance'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { BTYPE_LIST, FLUID_LIST, ITEM_LIST, RECIPE_LIST } from '@/persistence/codec/tables'
import { BitReader } from '@/persistence/codec/bits'
import { EMERGENT_RULES } from '@/data/reactions'
import { ENG_PERKS, MAIN_STAGES } from '@/data/stages'
import { FORM_LIST, SUBSTANCE_LIST } from '@/data/substances'
import { MERGER_MODES } from '@/data/buildings'
import { crc8, fromBase64Url, inflateRaw } from '@/persistence/codec/envelope'
import { createBuilding } from '@/buildings/factory'
import { ensureFreeContracts } from '@/progression/contracts'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { generateMapFromSeed } from '@/world/map'
import { getObstacle } from '@/world/grid'
import { getOrderSpec } from '@/progression/stages'
import { getOre, inBounds, isHub, makeEmptyGrid } from '@/world/grid'
import { isBeltType, isFluidContainer, isPipeType, isThermalChamber } from '@/buildings/kinds'
import { isTank } from '@/buildings/tanks'
import { normalizeComp } from '@/simulation/chemistry/substances'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { saveGame } from '@/persistence/local'
import { syncLegacyChamberDirs } from '@/buildings/chambers'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'

export async function decodeAndApplySaveString(game, rawInput) {
  const trimmed = (rawInput || '').trim().replace(/\s+/g, '')
  if (!trimmed.startsWith('PF') || trimmed.length < 6) {
    throw new Error('存档格式无效（需以 PF 开头）')
  }
  let env
  try {
    env = fromBase64Url(trimmed.slice(2))
  } catch (_) {
    throw new Error('存档编码损坏，无法解析')
  }
  if (env.length < 3) throw new Error('存档数据不完整')

  const expectedCrc = env[env.length - 1]
  const actualCrc = crc8(env.subarray(0, env.length - 1))
  if (expectedCrc !== actualCrc) {
    throw new Error('存档校验失败，请确认字符串完整无遗漏')
  }

  const header = env[0]
  const fmtVer = header >>> 1
  const isDeflated = (header & 1) === 1
  if (fmtVer !== 1) throw new Error('存档格式无效')

  let body = env.subarray(1, env.length - 1)
  if (isDeflated) {
    try {
      body = await inflateRaw(body)
    } catch (_) {
      throw new Error('解压存档失败，当前浏览器不支持或数据损坏')
    }
  }

  const br = new BitReader(body)
  const saveGameVer = br.readVarUint()
  if (saveGameVer !== GAME_VERSION) {
    throw new Error('存档码格式无法识别，请确认存档码有效')
  }

  const seedLen = br.readVarUint()
  if (seedLen > 64) throw new Error('种子长度异常')
  const seedU8 = new Uint8Array(seedLen)
  for (let i = 0; i < seedLen; i++) seedU8[i] = br.read(8)
  const decodedSeed = new TextDecoder().decode(seedU8) || 'F-2026'

  const decodedCoins = br.readVarUint()
  const decodedOrderIndex = br.readVarUint()
  const decodedOrderProgress = br.readVarUint()
  const decodedPlaceDir = br.read(2)
  const decodedSpeed = br.read(1) === 1 ? 2 : 1
  const decodedCreative = br.read(1) === 1

  // Read deduplicated compPalette
  const palLen = br.readVarUint()
  const compPalette = []
  for (let i = 0; i < palLen; i++) {
    const eLen = br.readVarUint()
    const comp = {}
    for (let j = 0; j < eLen; j++) {
      const sIdx = br.readVarUint()
      const pct = br.read(7)
      const sid = SUBSTANCE_LIST[sIdx]
      if (sid && pct > 0) comp[sid] = pct / 100
    }
    compPalette.push(normalizeComp(comp))
  }

  const TEMP_ENC_OFFSET = 274
  const readTempCompact = () => (br.read(1) === 1 ? br.read(12) - TEMP_ENC_OFFSET : AMBIENT_TEMP)
  const readPortFiltersCompact = (b) => {
    const mask = br.read(4)
    b.portFilters = {}
    for (let d = 0; d < 4; d++) {
      if ((mask & (1 << d)) === 0) continue
      const cnt = br.readVarUint()
      const arr = []
      for (let j = 0; j < cnt; j++) {
        const isF = br.read(1)
        const idx = br.readVarUint()
        const k = isF ? FLUID_LIST[idx] : ITEM_LIST[idx]
        if (k) arr.push(k)
      }
      if (arr.length > 0) b.portFilters[d] = arr
    }
  }
  const readActiveRuleCompact = (b) => {
    const rIdx = br.readVarUint()
    if (rIdx > 0 && EMERGENT_RULES[rIdx - 1]) {
      b.activeRuleId = EMERGENT_RULES[rIdx - 1].id
      b.lastRuleId = b.activeRuleId
      b.progress = Math.min(0.999, br.readVarUint() / 1000)
    }
  }
  const readFluidBufCompact = (scale = 100) => {
    const out = {}
    const n = br.read(4)
    for (let i = 0; i < n; i++) {
      const fk = FLUID_LIST[br.readVarUint()]
      const val = br.readVarUint() / scale
      if (fk && val > 0) out[fk] = val
    }
    return out
  }
  const readMatCompact = (fallbackForm = 'gear') => {
    const tag = br.read(2)
    if (tag === 0) return null
    if (tag === 2) {
      const fluidKind = br.read(1) === 1 ? 'gas' : 'liquid'
      const cTemp = readTempCompact()
      const fluids = readFluidBufCompact(100)
      return { kind: 'canister', fluidKind, fluids, temp: cTemp }
    }
    if (tag === 3) {
      const n = Math.min(PACKER_MAX_ITEMS, br.readVarUint())
      const items = []
      for (let i = 0; i < n; i++) {
        const iKey = ITEM_LIST[br.read(4)] || 'iron_ore'
        const iTemp = readTempCompact()
        const iMat = readMatCompact(iKey)
        items.push({ type: iKey, temp: iTemp, mat: iMat })
      }
      return { kind: 'package', items }
    }
    const fIdx = br.readVarUint()
    const pIdx = br.readVarUint()
    const form = FORM_LIST[fIdx] || fallbackForm
    const comp = compPalette[pIdx]
    return comp ? evalSolidEntity({ form, comp }) : null
  }

  const bCount = br.readVarUint()
  if (bCount > COLS * ROWS) throw new Error('建筑数量异常')

  const parsedBuildings = []
  for (let i = 0; i < bCount; i++) {
    const pos = br.read(12)
    const tIdx = br.read(6)
    const dir = br.read(2)
    const type = BTYPE_LIST[tIdx]
    if (!type || pos >= COLS * ROWS) throw new Error('建筑数据损坏')
    const x = pos % COLS
    const y = Math.floor(pos / COLS)
    const b = createBuilding(type, dir)

    if (isBeltType(type) || type === 'splitter') {
      const iIdx = br.read(4)
      if (iIdx > 0 && ITEM_LIST[iIdx - 1]) {
        const iTemp = readTempCompact()
        const iMat = readMatCompact(ITEM_LIST[iIdx - 1])
        const iMeltProg = br.read(1) === 1 ? br.read(7) / 100 : 0
        b.item = {
          type: ITEM_LIST[iIdx - 1],
          temp: iTemp,
          mat: iMat,
          meltProg: iMeltProg,
          progress: 0.5,
          fromDir: (dir + 2) % 4,
          moved: false,
        }
      }
      if (type === 'splitter') b.rr = br.read(2) % 3
    } else if (type === 'storage') {
      b.outPaused = br.read(1) === 1
      b.outMask = br.read(4)
      b.closedMask = br.read(4)
      const runCount = br.readVarUint()
      for (let r = 0; r < runCount; r++) {
        const iKey = ITEM_LIST[br.read(4)]
        const cnt = br.readVarUint()
        const tVal = readTempCompact()
        const mObj = readMatCompact(iKey || 'gear')
        if (iKey) {
          for (let k = 0; k < cnt && b.items.length < STORAGE_CAP; k++) {
            b.items.push({ type: iKey, temp: tVal, mat: mObj })
          }
        }
      }
      readPortFiltersCompact(b)
    } else if (type === 'merger') {
      const mIdx = br.read(3)
      b.mode = (MERGER_MODES[mIdx] && MERGER_MODES[mIdx].id) || 'alt'
      for (const sd of ['L', 'C', 'R']) {
        const iIdx = br.read(4)
        if (iIdx > 0 && ITEM_LIST[iIdx - 1]) {
          const iTemp = readTempCompact()
          const iMat = readMatCompact(ITEM_LIST[iIdx - 1])
          b.inSlots[sd] = { type: ITEM_LIST[iIdx - 1], temp: iTemp, mat: iMat }
        }
      }
      const qLen = br.read(3)
      for (let q = 0; q < qLen; q++) {
        const iIdx = br.read(4)
        const qTemp = readTempCompact()
        const qMat = readMatCompact(ITEM_LIST[iIdx - 1] || 'gear')
        if (iIdx > 0 && ITEM_LIST[iIdx - 1])
          b.syncQueue.push({ type: ITEM_LIST[iIdx - 1], temp: qTemp, mat: qMat })
      }
    } else if (isFluidContainer(type)) {
      if (type === 'valve') {
        b.open = br.read(1) === 1
        b.flowRate = Math.max(0, Math.min(1, br.read(7) / 100))
      }
      b.fluids = readFluidBufCompact(10)
      b.temp = readTempCompact()
      syncLegacyFluidFields(b)
      if (isTank(type)) {
        b.ventOpen = br.read(1) === 1
        const sLen = br.readVarUint()
        b.solids = []
        for (let s = 0; s < sLen; s++) {
          const iKey = ITEM_LIST[br.readVarUint()]
          const sTemp = readTempCompact()
          const sMat = readMatCompact(iKey || 'gear')
          if (iKey) b.solids.push({ type: iKey, temp: sTemp, mat: sMat })
        }
        b.topPortMask = br.read(4)
        b.closedMask = br.read(4)
        readPortFiltersCompact(b)
        readActiveRuleCompact(b)
      }
      if (isPipeType(type)) {
        b.closedMask = br.read(4)
      }
    } else if (type === 'intake') {
      const bmIdx = br.read(2)
      b.blowMode = bmIdx === 1 ? 'env' : bmIdx === 2 ? 'pipe' : 'auto'
      b.targetRpm = Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, br.readVarUint()))
      b.speedMult = b.targetRpm / INTAKE_BASE_RPM
    } else if (type === 'gas_sep') {
      b.outMask = br.read(4)
      b.closedMask = br.read(4)
      readPortFiltersCompact(b)
    } else if (type === 'heat_pipe') {
      b.closedMask = br.read(4)
      b.temp = readTempCompact()
    } else if (type === 'heat_exchanger') {
      b.temp = readTempCompact()
      b.closedMask = br.read(4)
      b.fluidClosedMask = br.read(4)
      b.fluids = readFluidBufCompact(10)
      syncLegacyFluidFields(b)
    } else if (type === 'electrolyzer') {
      const ho = br.read(3)
      const oo = br.read(3)
      b.h2OutDir = ho < 4 ? ho : -1
      b.o2OutDir = oo < 4 ? oo : -1
      b.closedMask = br.read(4)
    } else if (type === 'cell') {
      b.closedMask = br.read(4)
      const cmIdx = br.read(2)
      b.cellMode = cmIdx === 1 ? 'discharge' : cmIdx === 2 ? 'charge' : 'auto'
      b.temp = readTempCompact()
      const anL = br.read(4)
      b.anode = []
      for (let k = 0; k < anL; k++) {
        const ik = ITEM_LIST[br.read(4)]
        if (ik) b.anode.push({ type: ik, temp: b.temp })
      }
      const caL = br.read(4)
      b.cathode = []
      for (let k = 0; k < caL; k++) {
        const ik = ITEM_LIST[br.read(4)]
        if (ik) b.cathode.push({ type: ik, temp: b.temp })
      }
      b.electrolyte = readFluidBufCompact(100)
      b.gasIn = readFluidBufCompact(1)
      b.pbRxnProg = Math.min(0.999, br.readVarUint() / 1000)
      b.pbChargeProg = Math.min(0.999, br.readVarUint() / 1000)
      b.ironConsFrac = Math.min(0.999, br.readVarUint() / 1000)
    } else if (type === 'tank_ext') {
      const mrIdx = br.read(2)
      b.modRole = (TANK_MOD_ROLES[mrIdx] && TANK_MOD_ROLES[mrIdx].id) || 'cap'
      b.topPortMask = br.read(4)
      b.closedMask = br.read(4)
      readPortFiltersCompact(b)
    } else if (type === 'chamber_ext') {
      const mrIdx = br.read(2)
      b.modRole = (CHAMBER_MOD_ROLES[mrIdx] && CHAMBER_MOD_ROLES[mrIdx].id) || 'port'
      b.closedMask = br.read(4)
      b.solidOutMask = br.read(4)
      b.gasOutMask = br.read(4)
      b.fuelInMask = br.read(4)
      readPortFiltersCompact(b)
      syncLegacyChamberDirs(b)
    } else if (type === 'coal_gen') {
      b.burning = br.read(1) === 1
      const qCnt = br.read(2)
      b.fuelQueue = new Array(qCnt).fill('coal')
    } else if (type === 'miner') {
      b._hasOut = br.read(1) === 1
    } else if (isThermalChamber(type)) {
      b.closedMask = br.read(4)
      b.burnEnabled = br.read(1) === 1
      b.targetTempC = Math.min(SMELTER_MAX_TEMP_C, br.readVarUint())
      b.backPressBar = br.readVarUint() / 10
      b.chamberTemp = readTempCompact()
      const sLen = br.read(4)
      b.solids = []
      for (let s = 0; s < sLen; s++) {
        const iKey = ITEM_LIST[br.read(4)]
        const sTemp = readTempCompact()
        const sMat = readMatCompact(iKey || 'gear')
        if (iKey) b.solids.push({ type: iKey, temp: sTemp, mat: sMat })
      }
      const fLen = br.read(4)
      b.fuelBuf = []
      for (let f = 0; f < fLen; f++) {
        const fKey = ITEM_LIST[br.read(4)]
        if (fKey) b.fuelBuf.push({ type: fKey, temp: AMBIENT_TEMP })
      }
      b.waterInL = br.readVarUint() / 100
      b.ch3ohInL = br.readVarUint() / 100
      b.solidOutMask = br.read(4)
      b.gasOutMask = br.read(4)
      b.fuelInMask = br.read(4)
      readPortFiltersCompact(b)
      syncLegacyChamberDirs(b)
      readActiveRuleCompact(b)
      b.gasesIn = readFluidBufCompact(100)
      b.gasOutBuf = readFluidBufCompact(100)
      b.liqOutBuf = readFluidBufCompact(100)
      const oqLen = br.read(4)
      b.outputQueue = []
      for (let q = 0; q < oqLen; q++) {
        const iKey = ITEM_LIST[br.readVarUint()]
        const qTemp = readTempCompact()
        const qMat = readMatCompact(iKey || 'gear')
        if (iKey) b.outputQueue.push({ type: iKey, temp: qTemp, mat: qMat })
      }
    } else if (type === 'caster') {
      const mdIdx = br.read(3)
      b.mold = (CAST_MOLDS[mdIdx] && CAST_MOLDS[mdIdx].id) || 'gear'
      b.temp = readTempCompact()
      b.inFluids = readFluidBufCompact(10)
      b.inTemp = readTempCompact()
      if (br.read(1) === 1) {
        b.crafting = true
        b.activeMat = readMatCompact(b.mold)
        b.castTemp = readTempCompact()
        b.progress = Math.min(1, br.readVarUint() / 1000)
      }
      const oIdx = br.read(4)
      if (oIdx > 0 && ITEM_LIST[oIdx - 1]) {
        b.outputItem = ITEM_LIST[oIdx - 1]
        b.outputTemp = readTempCompact()
        b.outputMat = readMatCompact(b.mold)
      }
    } else if (type === 'assembler') {
      const rIdx = br.read(2)
      b.recipe = RECIPE_LIST[rIdx] || 'circuit'
      b.crafting = br.read(1) === 1
      const hasOut = br.read(1) === 1
      b.outputItem = hasOut ? b.recipe : null
      const rec = ASSEMBLER_RECIPES[b.recipe]
      for (const k of Object.keys(rec.inputs)) {
        const cnt = br.read(2)
        if (cnt > 0) b.buffer[k] = cnt
      }
    } else if (type === 'packer') {
      b.mode = br.read(1) === 1 ? 'unpack' : 'pack'
      b.packPolicy = br.read(1) === 1 ? 'timer' : 'count'
      b.packIntervalSec = Math.max(0.5, br.readVarUint() / 2)
      b.packTargetCount = Math.max(1, Math.min(PACKER_MAX_ITEMS, br.read(4) + 1))
      b.packTimer = br.readVarUint() / 10
      const bfN = br.readVarUint()
      for (let j = 0; j < bfN; j++) {
        const iKey = ITEM_LIST[br.read(4)]
        const iTemp = readTempCompact()
        const iMat = readMatCompact(iKey || 'gear')
        if (iKey) b.buf.push({ type: iKey, temp: iTemp, mat: iMat, meltProg: 0 })
      }
      const oqN = br.readVarUint()
      for (let j = 0; j < oqN; j++) {
        const iKey = ITEM_LIST[br.read(4)]
        const iTemp = readTempCompact()
        const iMat = readMatCompact(iKey || 'gear')
        if (iKey) b.outQueue.push({ type: iKey, temp: iTemp, mat: iMat, meltProg: 0 })
      }
    } else if (type === 'bottler') {
      b.mode = br.read(1) === 1 ? 'empty' : 'fill'
      b.temp = readTempCompact()
      b.fluids = readFluidBufCompact(100)
      syncLegacyFluidFields(b)
      const oqN = br.readVarUint()
      for (let j = 0; j < oqN; j++) {
        const iKey = ITEM_LIST[br.read(4)]
        const iTemp = readTempCompact()
        const iMat = readMatCompact(iKey || 'canister')
        if (iKey) b.outQueue.push({ type: iKey, temp: iTemp, mat: iMat, meltProg: 0 })
      }
    }
    parsedBuildings.push({ x, y, b })
  }

  // Apply atomically only after full validation succeeds
  generateMapFromSeed(game, decodedSeed)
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
      game.world.grid[y][x] = b
    }
  }
  game.economy.coins = decodedCoins
  game.progress.orderIndex = decodedOrderIndex
  game.progress.orderProgress = decodedOrderProgress
  game.progress.currentOrder = getOrderSpec(game.progress.orderIndex)
  const decodedDelivered = {}
  const dCnt = br.read(4)
  for (let i = 0; i < dCnt; i++) {
    const iIdx = br.read(4)
    const cnt = br.readVarUint()
    if (ITEM_LIST[iIdx] && cnt > 0) decodedDelivered[ITEM_LIST[iIdx]] = cnt
  }
  const decodedDeliveredFluids = {}
  const dfCnt = br.read(4)
  for (let i = 0; i < dfCnt; i++) {
    const fIdx = br.read(4)
    const volX10 = br.readVarUint()
    if (FLUID_LIST[fIdx] && volX10 > 0) decodedDeliveredFluids[FLUID_LIST[fIdx]] = volX10 / 10
  }
  game.runtime.placeDir = decodedPlaceDir
  game.runtime.speedMult = decodedSpeed
  game.runtime.creativeMode = decodedCreative
  game.emit({ type: 'reset-view' })
  game.economy.deliveredCounts = decodedDelivered
  game.economy.deliveredFluids = decodedDeliveredFluids
  game.economy.hubFluidCoinFrac = 0
  game.progress.stageIndex = br.readVarUint()
  const spCnt = br.readVarUint()
  game.progress.stageProg = {}
  for (let i = 0; i < spCnt; i++) {
    const kLen = br.readVarUint()
    const kb = new Uint8Array(kLen)
    for (let j = 0; j < kLen; j++) kb[j] = br.read(8)
    const pk = new TextDecoder().decode(kb)
    const pv = br.readVarUint() / 10
    if (pk) game.progress.stageProg[pk] = pv
  }
  game.progress.activePerks = []
  game.progress.pendingPerkChoices = []
  game.progress.freeContracts = []
  game.progress.selectedContractIdx = 0
  const pkCnt = br.readVarUint()
  for (let i = 0; i < pkCnt; i++) {
    const pIdx = br.readVarUint()
    if (ENG_PERKS[pIdx] && !game.progress.activePerks.includes(ENG_PERKS[pIdx].id))
      game.progress.activePerks.push(ENG_PERKS[pIdx].id)
  }
  if (game.progress.stageIndex >= MAIN_STAGES.length) ensureFreeContracts(game)

  recomputePowerGrid(game)

  saveGame(game)
  game.emit({ type: 'hud' })

  game.emit({ type: 'restored' })
  return { version: saveGameVer, seed: game.world.mapSeed, count: parsedBuildings.length }
}
