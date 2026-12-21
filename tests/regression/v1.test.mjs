import { domMap, store } from './dom.mjs'
import { test, beforeEach } from 'vitest'
import assert from 'node:assert'
import { game } from '@/app/session'
import { createGame } from '@/core/state'
import { ui } from '@/ui/state'
import { handleEvent } from '@/app/events'
import { mulberry32 } from '@/core/random'
import { SAVE_VERSION as GAME_VERSION, SAVE_KEY } from '@/persistence/version'
import { getEnvTemp, getEnvWindSpeed } from '@/simulation/environment/temperature'
import { cToK } from '@/data/substances'
import { getSubstancePhase } from '@/simulation/chemistry/substances'
import { evalSolidEntity, buildCastMaterial } from '@/simulation/chemistry/materials'
import { getObstacle } from '@/world/grid'
import { evaluatePlacement, placeAt } from '@/world/placement'
import { isHub, getOre } from '@/world/grid'
import { createBuilding } from '@/buildings/factory'
import { getBuildingPowerDemand, isPipeType, isFluidContainer, canHeatConductTarget } from '@/buildings/kinds'
import { getChamberSolidOutMask, getChamberGasOutMask } from '@/buildings/chambers'
import { getPortFilterList, setPortFilterList, setChamberPortRole } from '@/buildings/ports'
import { isHeatPortLockedDir } from '@/buildings/connections'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { getCurrentStageSpec, recordStageSolidDelivery } from '@/progression/stages'
import { saveGame, loadGame } from '@/persistence/local'
import { encodeSaveString } from '@/persistence/codec/encode'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { syncInspectorTabUI } from '@/ui/inspector/tabState'
import { captureBuildingSnapshot } from '@/simulation/telemetry'
import { getStatsMetricsForBuilding } from '@/ui/inspector/metrics'
import { drawGenericBuildingObserve } from '@/ui/inspector/observeMachine'
import { updateInspector } from '@/ui/inspector/inspector'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { getSmartRecommendedKeys } from '@/buildings/recommendations'
import { renderPortsTabView } from '@/ui/ports/diagram'
import { getBeltInputs } from '@/buildings/routing'
import { stepSimulation } from '@/simulation/step'

const initialUI = { ...ui }
const eq = (a, b, msg) => assert.deepStrictEqual(a, b, msg)
const grid = () => game.world.grid
const selectCell = (x, y) => {
  ui.selectedCell = { x, y }
}

beforeEach(() => {
  Object.assign(game, createGame({ storage: localStorage, emit: handleEvent, random: mulberry32(462) }))
  Object.assign(ui, initialUI, { particles: [], incomeLog: [], cachedWaterTiles: [] })
  for (const element of Object.values(domMap)) {
    element.children.length = 0
    element.textContent = ''
    element.innerHTML = ''
    element.classList._set.clear()
  }
  assert.strictEqual(GAME_VERSION, 1, 'GAME_VERSION === 1')
  store[SAVE_KEY] = JSON.stringify({
    mapSeed: 'F-2026',
    coins: 100,
    orderIndex: 0,
    orderProgress: 0,
    buildings: [],
  })
  assert.ok(loadGame(game))
  for (let y = 5; y < 22; y++) for (let x = 5; x < 22; x++) grid()[y][x] = null
})
const clearArea = (x0, y0, w, h) => {
  for (let dy = 0; dy < h; dy++)
    for (let dx = 0; dx < w; dx++) {
      if (!isHub(game, x0 + dx, y0 + dy)) grid()[y0 + dy][x0 + dx] = null
    }
}
function findClearRow25(startY) {
  for (let y = startY; y < 44; y++) {
    let ok = true
    for (let x = 2; x <= 10; x++) {
      if (isHub(game, x, y) || getObstacle(game, x, y) || getOre(game, x, y)) {
        ok = false
        break
      }
    }
    if (ok) return y
  }
  return startY
}
function setupPorts() {
  // 2. v40 single-tile multi-port smelter (2 solid-out + 2 gas-out, zero leakage)
  const sm = createBuilding('smelter', 0)
  grid()[10][10] = sm
  setChamberPortRole(sm, 0, 'solid')
  setPortFilterList(sm, 0, ['copper_ingot'])
  setChamberPortRole(sm, 1, 'solid')
  setPortFilterList(sm, 1, ['feo'])
  setChamberPortRole(sm, 2, 'gas')
  setPortFilterList(sm, 2, ['so2'])
  setChamberPortRole(sm, 3, 'gas')
  setPortFilterList(sm, 3, ['steam', 'co2'])
  const stN = createBuilding('storage', 0)
  stN.outPaused = true
  grid()[9][10] = stN
  const stE = createBuilding('storage', 1)
  stE.outPaused = true
  grid()[10][11] = stE
  const pipeS = createBuilding('pipe', 2)
  grid()[11][10] = pipeS
  const pipeW = createBuilding('pipe', 3)
  grid()[10][9] = pipeW
  sm.outputQueue = [
    { type: 'copper_ingot', temp: 300 },
    { type: 'feo', temp: 300 },
    { type: 'iron_ingot', temp: 300 },
  ]
  sm.gasOutBuf = { so2: 100, steam: 100, co2: 100, o2: 100 }
  sm.chamberPress = 2.0
  sm.ch3ohInL = 1.75

  // 3. v40 storage 2-pass whitelist
  const stSrc = createBuilding('storage', 1)
  stSrc.outMask = (1 << 1) | (1 << 2)
  setPortFilterList(stSrc, 1, ['iron_ingot', 'copper_ingot'])
  stSrc.items = [
    { type: 'iron_ingot', temp: 25 },
    { type: 'coal', temp: 25 },
    { type: 'copper_ingot', temp: 25 },
  ]
  grid()[15][10] = stSrc
  const stDstE = createBuilding('storage', 1)
  stDstE.outPaused = true
  grid()[15][11] = stDstE
  const stDstS = createBuilding('storage', 2)
  stDstS.outPaused = true
  grid()[16][10] = stDstS

  // 4. v40 tank fluid whitelist to pipes
  const tk = createBuilding('tank', 0)
  tk.fluids = { h2so4: 10, water: 10 }
  tk.volL = 20
  setPortFilterList(tk, 1, ['h2so4'])
  grid()[15][15] = tk
  const tkPipeE = createBuilding('pipe', 1)
  grid()[15][16] = tkPipeE
  const tkPipeS = createBuilding('pipe', 2)
  grid()[16][15] = tkPipeS

  // 5. v39 lead-acid cell partial progress persistence
  const cell = createBuilding('cell', 0)
  cell.anode = [
    { type: 'lead_ingot', temp: 25 },
    { type: 'lead_ingot', temp: 25 },
  ]
  cell.cathode = [
    { type: 'pbo2', temp: 25 },
    { type: 'pbo2', temp: 25 },
  ]
  cell.pbRxnProg = 0.44
  grid()[18][18] = cell

  for (let i = 0; i < 15; i++) stepSimulation(game, 0.2)

  return { sm, stN, stE, pipeS, pipeW, stDstE, stDstS, tkPipeE, tkPipeS, cell }
}
function restoreLegacyFilters() {
  store[SAVE_KEY] = JSON.stringify({
    mapSeed: 'F-2026',
    coins: 100,
    orderIndex: 0,
    orderProgress: 0,
    buildings: [
      {
        x: 10,
        y: 10,
        t: 'smelter',
        d: 0,
        sm: { so: 0, go: 1, fi: -1, cm: 0, sf: 'copper_ingot', gf: 'so2', ct: 25 },
      },
      {
        x: 11,
        y: 10,
        t: 'chamber_ext',
        d: 0,
        ce: { mr: 'port', so: 2, go: 3, fi: -1, cm: 0, sf: 'feo', gf: 'steam' },
      },
    ],
  })
  loadGame(game)
  // Clear both smelter filters and both chamber_ext filters to "全部放行"
  setPortFilterList(grid()[10][10], 0, [])
  setPortFilterList(grid()[10][10], 1, [])
  setPortFilterList(grid()[10][11], 2, [])
  setPortFilterList(grid()[10][11], 3, [])
}
test('1. 合金齿轮', () => {
  // 1. v38 regression: alloy gear flag
  const alloyMat = buildCastMaterial({ molten_iron: 1.5, molten_copper: 1.5 })
  assert.strictEqual(alloyMat.isAlloy, true, 'v38: buildCastMaterial marks alloy')
})
test('2. 单格热腔四向过滤', () => {
  const { sm, stN, stE, pipeS, pipeW } = setupPorts()
  eq(
    stN.items.map((i) => i.type),
    ['copper_ingot'],
    'Smelter N -> copper_ingot only',
  )
  eq(
    stE.items.map((i) => i.type),
    ['feo'],
    'Smelter E -> feo only',
  )
  eq(
    sm.outputQueue.map((i) => i.type),
    ['iron_ingot'],
    'Smelter unclaimed stays in queue',
  )
  assert.ok((pipeS.fluids.so2 || 0) > 50 && !pipeS.fluids.steam, 'Smelter S -> so2 only')
  assert.ok(
    (pipeW.fluids.steam || 0) > 20 && (pipeW.fluids.co2 || 0) > 20 && !pipeW.fluids.so2,
    'Smelter W -> steam & co2 only',
  )
})
test('3. 仓库两轮过滤', () => {
  const { stDstE, stDstS } = setupPorts()
  eq(stDstE.items.map((i) => i.type).sort(), ['copper_ingot', 'iron_ingot'], 'Storage E -> ingots only')
  eq(
    stDstS.items.map((i) => i.type),
    ['coal'],
    'Storage S -> unclaimed coal only',
  )
})
test('4. 储罐流体过滤', () => {
  const { tkPipeE, tkPipeS } = setupPorts()
  assert.ok((tkPipeE.fluids.h2so4 || 0) > 0.1 && !(tkPipeE.fluids.water > 0.01), 'Tank E -> h2so4 only')
  assert.ok(
    (tkPipeS.fluids.water || 0) > 0.1 && !(tkPipeS.fluids.h2so4 > 0.01),
    'Tank S -> unclaimed water only',
  )
})
test('5. 铅酸电池进度', async () => {
  setupPorts()
  const code = await encodeSaveString(game)
  await decodeAndApplySaveString(game, code)
  assert.ok(Math.abs((grid()[18][18].pbRxnProg || 0) - 0.44) < 0.01, 'v39: Binary cell pbRxnProg preserved')
})
test('6. 端口面板', () => {
  const { sm } = setupPorts()
  // 6. UI rendering check
  selectCell(10, 10)
  syncInspectorTabUI(true, true, true)
  assert.strictEqual(domMap['inspTabPorts'].textContent, '🔌 接口 · 4滤', 'Ports tab badge')
  renderPortsTabView(10, 10, sm, true)
  assert.ok(domMap['portConfigDrawer'].classList.contains('show'), 'portConfigDrawer visible')
})
test('7. 直连电池与枢纽', () => {
  // 7. v41 Fix P1-A: Tank whitelist enforced for direct Electrochem Cell & direct Hub delivery
  const tkCell = createBuilding('tank', 0)
  tkCell.fluids = { h2: 1500, o2: 1500 }
  tkCell.volL = 3000
  tkCell.closedMask = (1 << 0) | (1 << 2) | (1 << 3) // only E(1) open
  tkCell.topPortMask = 1 << 1
  setPortFilterList(tkCell, 1, ['o2'])
  grid()[7][7] = tkCell
  const directCell = createBuilding('cell', 1)
  grid()[7][8] = directCell

  const tkHub = createBuilding('tank', 0)
  tkHub.fluids = { h2: 1500, o2: 1500 }
  tkHub.volL = 3000
  tkHub.closedMask = (1 << 0) | (1 << 2) | (1 << 3) // only E(1) open into Hub
  tkHub.topPortMask = 1 << 1
  setPortFilterList(tkHub, 1, ['o2'])
  let hubX = -1,
    hubY = -1
  for (let y = 0; y < 48 && hubX < 0; y++)
    for (let x = 0; x < 48 && hubX < 0; x++)
      if (isHub(game, x, y)) {
        hubX = x
        hubY = y
      }
  const hubLeftX = hubX - 1
  grid()[hubY][hubLeftX] = tkHub
  const delivBeforeH2 = game.economy.deliveredFluids.h2 || 0
  const delivBeforeO2 = game.economy.deliveredFluids.o2 || 0

  for (let i = 0; i < 5; i++) stepSimulation(game, 0.2)

  assert.ok(
    (directCell.gasIn.o2 || 0) > 200 && !(directCell.gasIn.h2 > 0.1),
    'P1-A: Direct cell only pulls whitelisted O2, zero H2',
  )
  assert.ok(
    (game.economy.deliveredFluids.o2 || 0) - delivBeforeO2 > 200,
    'P1-A: Direct Hub receives whitelisted O2',
  )
  assert.strictEqual(
    (game.economy.deliveredFluids.h2 || 0) - delivBeforeH2,
    0,
    'P1-A: Direct Hub receives ZERO filtered-out H2',
  )
})
test('8. 反应中存档', async () => {
  setupPorts()
  // 8. v41 Fix P2: Tank mid-reaction binary save/load preserves remaining yield
  const tkAcid = createBuilding('tank', 0)
  tkAcid.closedMask = 15 // sealed
  tkAcid.temp = 200
  tkAcid.fluids = { so2: 1200, o2: 700, water: 3.0 }
  let acidX = 14,
    acidY = 14
  for (let y = 12; y < 20; y++)
    for (let x = 12; x < 20; x++)
      if (!grid()[y][x] && !isHub(game, x, y) && !getObstacle(game, x, y)) {
        acidX = x
        acidY = y
        break
      }
  grid()[acidY][acidX] = tkAcid
  // Run ~20% of sulfuric_acid_synthesis (duration ~4s -> step 0.8s)
  for (let i = 0; i < 4; i++) stepSimulation(game, 0.2)
  assert.strictEqual(tkAcid.activeRuleId, 'sulfuric_acid_synthesis', 'P2: Sulfuric acid reaction active')
  const progMid = tkAcid.progress
  assert.ok(progMid > 0.05 && progMid < 0.9, 'P2: Reaction in progress before export')

  // Export binary v41 save mid-reaction, wipe, and re-import
  const code = await encodeSaveString(game)
  grid()[10][10] = null
  grid()[15][10] = null
  grid()[15][15] = null
  grid()[18][18] = null
  grid()[acidY][acidX] = null
  const info = await decodeAndApplySaveString(game, code)
  assert.ok(info, 'Binary v41 decode ok')
  assert.strictEqual(getChamberSolidOutMask(grid()[10][10]), 3, 'Binary smelter solidOutMask')
  assert.strictEqual(getChamberGasOutMask(grid()[10][10]), 12, 'Binary smelter gasOutMask')
  eq(getPortFilterList(grid()[10][10], 3), ['steam', 'co2'], 'Binary smelter W filter')
  assert.ok(Math.abs((grid()[10][10].ch3ohInL || 0) - 1.75) < 0.05, 'v39: Binary ch3ohInL preserved')
  assert.ok(Math.abs((grid()[18][18].pbRxnProg || 0) - 0.44) < 0.01, 'v39: Binary cell pbRxnProg preserved')
  eq(getPortFilterList(grid()[15][10], 1), ['iron_ingot', 'copper_ingot'], 'Binary storage E filter')
  eq(getPortFilterList(grid()[15][15], 1), ['h2so4'], 'Binary tank E filter')

  const tkAcid2 = grid()[acidY][acidX]
  assert.strictEqual(
    tkAcid2.activeRuleId,
    'sulfuric_acid_synthesis',
    'P2: activeRuleId preserved across binary save/load',
  )
  assert.ok(Math.abs(tkAcid2.progress - progMid) < 0.01, 'P2: progress preserved across binary save/load')
  for (let i = 0; i < 40; i++) stepSimulation(game, 0.2)
  assert.ok(
    (tkAcid2.fluids.h2so4 || 0) >= 1.55,
    `P2: Mid-reaction save/load completed full ~1.60L H2SO4 yield (got ${(tkAcid2.fluids.h2so4 || 0).toFixed(2)}L)`,
  )
})
test('9. 旧过滤器迁移', () => {
  // 9. v41 Fix P1-B: Legacy v39 localStorage JSON migrates sf/gf -> portFilters
  store[SAVE_KEY] = JSON.stringify({
    mapSeed: 'F-2026',
    coins: 100,
    orderIndex: 0,
    orderProgress: 0,
    buildings: [
      {
        x: 10,
        y: 10,
        t: 'smelter',
        d: 0,
        sm: { so: 0, go: 1, fi: -1, cm: 0, sf: 'copper_ingot', gf: 'so2', ct: 25 },
      },
      {
        x: 11,
        y: 10,
        t: 'chamber_ext',
        d: 0,
        ce: { mr: 'port', so: 2, go: 3, fi: -1, cm: 0, sf: 'feo', gf: 'steam' },
      },
    ],
  })
  loadGame(game)
  eq(
    getPortFilterList(grid()[10][10], 0),
    ['copper_ingot'],
    'P1-B: v39 smelter solidFilter migrated to portFilters[0]',
  )
  eq(getPortFilterList(grid()[10][10], 1), ['so2'], 'P1-B: v39 smelter gasFilter migrated to portFilters[1]')
  eq(
    getPortFilterList(grid()[10][11], 2),
    ['feo'],
    'P1-B: v39 chamber_ext solidFilter migrated to portFilters[2]',
  )
  eq(
    getPortFilterList(grid()[10][11], 3),
    ['steam'],
    'P1-B: v39 chamber_ext gasFilter migrated to portFilters[3]',
  )
})
test('10. 五类设备白名单', () => {
  // 10. v42 Fix #1: Tank whitelist enforced on regulator, turbine, hydro_turbine, gas_sep, steam_trap
  clearArea(2, 2, 16, 8)

  // 10a. HP Tank (O2-only E port, high pressure) -> regulator (dir=1, pulls from W)
  const tkReg = createBuilding('hp_tank', 0)
  tkReg.closedMask = 15 ^ (1 << 1) // only E open
  tkReg.topPortMask = 1 << 1
  setPortFilterList(tkReg, 1, ['o2'])
  tkReg.fluids = { h2: 4000, o2: 4000 }
  tkReg.pressure = 5
  const reg = createBuilding('regulator', 1) // dir=1 (E), pulls from W
  const pRegOut = createBuilding('pipe', 0)
  grid()[2][2] = tkReg
  grid()[2][3] = reg
  grid()[2][4] = pRegOut

  // 10b. Tank (O2-only E port, hot/pressurized) -> gas turbine (dir=1, pulls from W)
  const tkTurb = createBuilding('tank', 0)
  tkTurb.closedMask = 15 ^ (1 << 1)
  tkTurb.topPortMask = 1 << 1
  setPortFilterList(tkTurb, 1, ['o2'])
  tkTurb.fluids = { h2: 2000, o2: 2000, steam: 2000 }
  tkTurb.temp = 220
  tkTurb.pressure = 3
  const turb = createBuilding('turbine', 1)
  grid()[4][2] = tkTurb
  grid()[4][3] = turb

  // 10c. Tank (O2-only E port, pressurized water, water NOT whitelisted) -> hydro_turbine (dir=1, pulls from W)
  const tkHydro = createBuilding('tank', 0)
  tkHydro.closedMask = 15 ^ (1 << 1)
  tkHydro.topPortMask = 0 // bottom port
  setPortFilterList(tkHydro, 1, ['o2']) // water NOT whitelisted
  tkHydro.fluids = { water: 50 }
  tkHydro.pressure = 3
  const hydro = createBuilding('hydro_turbine', 1)
  const pHydroOut = createBuilding('pipe', 0)
  grid()[6][2] = tkHydro
  grid()[6][3] = hydro
  grid()[6][4] = pHydroOut

  // 10d. Tank (O2-only E port) -> powered gas_sep (dir=1, pulls from W)
  const tkSep = createBuilding('tank', 0)
  tkSep.closedMask = 15 ^ (1 << 1)
  tkSep.topPortMask = 1 << 1
  setPortFilterList(tkSep, 1, ['o2'])
  tkSep.fluids = { h2: 2000, o2: 2000 }
  const sep = createBuilding('gas_sep', 1)
  sep.targetGas = 'o2'
  const pSepA = createBuilding('pipe', 0)
  const pSepB = createBuilding('pipe', 0)
  const sepSolar = createBuilding('solar', 0)
  grid()[2][8] = tkSep
  grid()[2][9] = sep
  grid()[2][10] = pSepA
  grid()[3][9] = pSepB
  grid()[1][9] = sepSolar

  // 10e. Tank (O2-only E port, liquid water NOT whitelisted) -> steam_trap (dir=1, pulls from W)
  const tkTrap = createBuilding('tank', 0)
  tkTrap.closedMask = 15 ^ (1 << 1)
  tkTrap.topPortMask = 0
  setPortFilterList(tkTrap, 1, ['o2']) // water NOT whitelisted
  tkTrap.fluids = { water: 50 }
  const trap = createBuilding('steam_trap', 1)
  const pTrapOut = createBuilding('pipe', 0)
  grid()[5][8] = tkTrap
  grid()[5][9] = trap
  grid()[5][10] = pTrapOut

  for (let i = 0; i < 6; i++) stepSimulation(game, 0.2)

  assert.ok(
    !(pRegOut.fluids.h2 > 0.01) && !(reg.fluids?.h2 > 0.01),
    'v42 #1: Regulator respects tank whitelist (zero H2 leaked)',
  )
  assert.ok(
    (pRegOut.fluids.o2 || 0) > 10 || (reg.fluids?.o2 || 0) > 10,
    'v42 #1: Regulator still pulls whitelisted O2',
  )
  assert.ok(
    Math.abs((tkTurb.fluids.h2 || 0) - 2000) < 0.01 && Math.abs((tkTurb.fluids.steam || 0) - 2000) < 0.01,
    'v42 #1: Turbine respects tank whitelist (zero H2/steam consumed)',
  )
  assert.ok((tkTurb.fluids.o2 || 0) < 1995, 'v42 #1: Turbine still consumes whitelisted O2')
  assert.ok(
    Math.abs((tkHydro.fluids.water || 0) - 50) < 0.01 && !(pHydroOut.fluids.water > 0.01),
    'v42 #1: Hydro turbine respects tank whitelist (zero water pulled)',
  )
  assert.ok(
    !(pSepA.fluids.h2 > 0.01) && !(pSepB.fluids.h2 > 0.01) && Math.abs((tkSep.fluids.h2 || 0) - 2000) < 0.01,
    'v42 #1: Gas separator respects tank whitelist (zero H2 pulled)',
  )
  assert.ok(
    Math.abs((tkTrap.fluids.water || 0) - 50) < 0.01 && !(pTrapOut.fluids.water > 0.01),
    'v42 #1: Steam trap respects tank whitelist (zero water pulled)',
  )
})
test('11. 清空过滤器', () => {
  // 11. v42 Fix #2: Cleared v39-migrated filters stay cleared after save + reload (no resurrection)
  restoreLegacyFilters()
  saveGame(game)
  grid()[10][10] = null
  grid()[10][11] = null
  loadGame(game)
  eq(
    getPortFilterList(grid()[10][10], 0),
    [],
    'v42 #2: Cleared smelter solid filter does not resurrect after reload',
  )
  eq(
    getPortFilterList(grid()[10][10], 1),
    [],
    'v42 #2: Cleared smelter gas filter does not resurrect after reload',
  )
  eq(
    getPortFilterList(grid()[10][11], 2),
    [],
    'v42 #2: Cleared chamber_ext solid filter does not resurrect after reload',
  )
  eq(
    getPortFilterList(grid()[10][11], 3),
    [],
    'v42 #2: Cleared chamber_ext gas filter does not resurrect after reload',
  )
})
test('12. 热腔反应缓冲区', async () => {
  restoreLegacyFilters()
  // 12. v42 Fix #3: Binary save/load preserves thermal chamber mid-reaction buffers (gasOutBuf/gasesIn/liqOutBuf/outputQueue)
  const smMid = grid()[10][10]
  smMid.activeRuleId = 'copper_smelting'
  smMid.progress = 0.42
  smMid.gasesIn = { o2: 52.5 }
  smMid.gasOutBuf = { so2: 8.3 }
  smMid.liqOutBuf = { water: 0.65 }
  smMid.outputQueue = [
    { type: 'copper_ingot', temp: 420, mat: 'copper' },
    { type: 'feo', temp: 380, mat: 'iron' },
  ]
  const codeV42 = await encodeSaveString(game)
  grid()[10][10] = null
  const infoV42 = await decodeAndApplySaveString(game, codeV42)
  assert.ok(infoV42, 'v42 #3: Binary v42 decode ok')
  const smRestored = grid()[10][10]
  assert.strictEqual(smRestored.activeRuleId, 'copper_smelting', 'v42 #3: activeRuleId preserved')
  assert.ok(
    Math.abs((smRestored.gasOutBuf.so2 || 0) - 8.3) < 0.05,
    `v42 #3: Pending SO2 gasOutBuf preserved (got ${smRestored.gasOutBuf.so2})`,
  )
  assert.ok(
    Math.abs((smRestored.gasesIn.o2 || 0) - 52.5) < 0.05,
    `v42 #3: Pending O2 gasesIn preserved (got ${smRestored.gasesIn.o2})`,
  )
  assert.ok(
    Math.abs((smRestored.liqOutBuf.water || 0) - 0.65) < 0.05,
    `v42 #3: Pending water liqOutBuf preserved (got ${smRestored.liqOutBuf.water})`,
  )
  assert.strictEqual(smRestored.outputQueue.length, 2, 'v42 #3: Pending outputQueue length preserved')
  assert.strictEqual(smRestored.outputQueue[0].type, 'copper_ingot', 'v42 #3: outputQueue[0] type preserved')
  assert.strictEqual(smRestored.outputQueue[1].type, 'feo', 'v42 #3: outputQueue[1] type preserved')
})
test('13. 热管与换热器', async () => {
  // 13. v43 Heat Pipe & High-Efficiency Thermal Conduction
  clearArea(2, 24, 20, 14)

  // 13a. Heat pipe cannot transport solids or fluids
  const hpNoMat = createBuilding('heat_pipe', 0)
  assert.strictEqual(isPipeType('heat_pipe'), false, 'v43: heat_pipe is not a fluid pipe')
  assert.strictEqual(isFluidContainer('heat_pipe'), false, 'v43: heat_pipe is not a fluid container')
  const tkFluidSrc = createBuilding('tank', 0)
  tkFluidSrc.fluids = { water: 40 }
  tkFluidSrc.volL = 40
  tkFluidSrc.temp = 25
  const stSolidSrc = createBuilding('storage', 1)
  stSolidSrc.outMask = 1 << 1 // E -> into hpNoMat
  stSolidSrc.items = [{ type: 'iron_ingot', temp: 25 }]
  grid()[25][3] = stSolidSrc
  grid()[25][4] = hpNoMat
  grid()[25][5] = tkFluidSrc
  for (let i = 0; i < 6; i++) stepSimulation(game, 0.2)
  assert.strictEqual(hpNoMat.fluids, undefined, 'v43: heat_pipe never holds fluids')
  assert.strictEqual(hpNoMat.item, undefined, 'v43: heat_pipe never holds solid items')
  assert.strictEqual(stSolidSrc.items.length, 1, 'v43: storage does not push solids into heat_pipe')
  assert.ok(
    Math.abs((tkFluidSrc.fluids.water || 0) - 40) < 0.01,
    'v43: tank does not push water into heat_pipe',
  )

  // 13b. High-efficiency hot -> cold conduction + distance heat loss (1-tile vs 6-tile)
  // Short path (row 28): smelter(x=3) -> hp(x=4) -> tank(x=5)
  const smShort = createBuilding('smelter', 0)
  smShort.chamberTemp = 800
  smShort.targetTempC = 800
  const hpShort = createBuilding('heat_pipe', 0)
  const tkShort = createBuilding('tank', 0)
  tkShort.fluids = { water: 10 }
  tkShort.volL = 10
  tkShort.temp = 25
  grid()[28][3] = smShort
  grid()[28][4] = hpShort
  grid()[28][5] = tkShort

  // Long path (row 31): smelter(x=3) -> 6x hp(x=4..9) -> tank(x=10)
  const smLong = createBuilding('smelter', 0)
  smLong.chamberTemp = 800
  smLong.targetTempC = 800
  const hpChain = []
  grid()[31][3] = smLong
  for (let k = 0; k < 6; k++) {
    const hp = createBuilding('heat_pipe', 0)
    hpChain.push(hp)
    grid()[31][4 + k] = hp
  }
  const tkLong = createBuilding('tank', 0)
  tkLong.fluids = { water: 10 }
  tkLong.volL = 10
  tkLong.temp = 25
  grid()[31][10] = tkLong

  // Step 5 seconds (keep smelters at 800°C as constant heat sources to measure steady conduction & distance loss)
  for (let i = 0; i < 25; i++) {
    smShort.chamberTemp = 800
    smLong.chamberTemp = 800
    stepSimulation(game, 0.2)
  }
  assert.ok(
    tkShort.temp > 200,
    `v43: Short heat_pipe efficiently conducts heat to tank (got ${tkShort.temp.toFixed(1)}°C)`,
  )
  assert.ok(
    tkLong.temp > 60,
    `v43: Long 6-tile heat_pipe conducts heat across distance (got ${tkLong.temp.toFixed(1)}°C)`,
  )
  assert.ok(
    tkShort.temp > tkLong.temp + 25,
    `v43: Distance heat loss causes long path (${tkLong.temp.toFixed(1)}°C) < short path (${tkShort.temp.toFixed(1)}°C)`,
  )
  assert.ok(
    hpChain[0].temp > hpChain[2].temp && hpChain[2].temp > hpChain[5].temp,
    `v43: Monotonic hot->cold gradient along heat_pipe chain (${hpChain[0].temp.toFixed(0)} > ${hpChain[2].temp.toFixed(0)} > ${hpChain[5].temp.toFixed(0)})`,
  )

  // 13c. Fixed "导热" port locking on connected machines & all 4 sides of heat_exchanger
  assert.strictEqual(
    isHeatPortLockedDir(game, 3, 28, 1),
    true,
    'v43: Smelter E port facing heat_pipe is locked as thermal',
  )
  assert.strictEqual(
    isHeatPortLockedDir(game, 3, 28, 3),
    false,
    'v43: Smelter W port (empty) is not thermal-locked',
  )
  assert.strictEqual(
    isHeatPortLockedDir(game, 5, 28, 3),
    true,
    'v43: Tank W port facing heat_pipe is locked as thermal',
  )

  const hxHot = createBuilding('heat_exchanger', 0)
  hxHot.temp = 500
  const hxCold = createBuilding('heat_exchanger', 0)
  hxCold.temp = -15
  grid()[34][4] = hxHot
  grid()[34][10] = hxCold

  // Render ports tab for heat_exchanger and verify all 4 ports show 导热
  selectCell(4, 34)
  renderPortsTabView(4, 34, hxHot, true)
  const hxCross = domMap['portsCrossGrid']
  const hxAirNodes = hxCross.children.filter(
    (c) => (c.innerHTML || '').includes('🌬️空气换热') || (c.innerHTML || '').includes('🔥导热'),
  )
  assert.strictEqual(
    hxAirNodes.length,
    4,
    'v43/v46: Standalone heat exchanger shows all 4 thermal/air-exchange ports',
  )

  // Render ports tab for smelter connected to heat_pipe on E(1)
  domMap['portsCrossGrid'].children.length = 0
  selectCell(3, 28)
  renderPortsTabView(3, 28, smShort, true)
  const smCross = domMap['portsCrossGrid']
  const smThermalNodes = smCross.children.filter((c) => (c.innerHTML || '').includes('🔥导热'))
  assert.strictEqual(smThermalNodes.length, 1, 'v43: Machine port connected to heat_pipe is fixed as 🔥导热')

  // 13d. Heat exchanger air heat exchange (hot cools & warms air; cold warms toward ambient)
  const envBeforeHot = getEnvTemp(game, 4, 34)
  for (let i = 0; i < 20; i++) stepSimulation(game, 0.2)
  assert.ok(
    hxHot.temp < 300,
    `v43: Hot heat_exchanger cools via air exchange (500°C -> ${hxHot.temp.toFixed(1)}°C)`,
  )
  assert.ok(
    getEnvTemp(game, 4, 34) > envBeforeHot + 5,
    `v43: Hot heat_exchanger heats local air (${envBeforeHot.toFixed(1)} -> ${getEnvTemp(game, 4, 34).toFixed(1)}°C)`,
  )
  assert.ok(
    hxCold.temp > 5,
    `v43: Cold heat_exchanger warms toward ambient air (-15°C -> ${hxCold.temp.toFixed(1)}°C)`,
  )

  // 13e. JSON + Binary save/load persistence for heat_pipe & heat_exchanger
  hpShort.closedMask = (1 << 0) | (1 << 2) // N & S closed
  const hpTempBefore = hpShort.temp
  const hxTempBefore = hxHot.temp
  saveGame(game)
  grid()[28][4] = null
  grid()[34][4] = null
  loadGame(game)
  assert.strictEqual(grid()[28][4].type, 'heat_pipe', 'v43: JSON load restores heat_pipe')
  assert.strictEqual(grid()[28][4].closedMask, 5, 'v43: JSON load restores heat_pipe closedMask')
  assert.ok(Math.abs(grid()[28][4].temp - hpTempBefore) < 2, 'v43: JSON load restores heat_pipe temp')
  assert.ok(Math.abs(grid()[34][4].temp - hxTempBefore) < 2, 'v43: JSON load restores heat_exchanger temp')

  const codeV43 = await encodeSaveString(game)
  grid()[28][4] = null
  grid()[34][4] = null
  const infoV43 = await decodeAndApplySaveString(game, codeV43)
  assert.ok(infoV43, 'v43: Binary v43 decode ok')
  assert.strictEqual(grid()[28][4].type, 'heat_pipe', 'v43: Binary load restores heat_pipe')
  assert.strictEqual(grid()[28][4].closedMask, 5, 'v43: Binary load restores heat_pipe closedMask')
  assert.ok(Math.abs(grid()[28][4].temp - hpTempBefore) < 2, 'v43: Binary load restores heat_pipe temp')
  assert.ok(Math.abs(grid()[34][4].temp - hxTempBefore) < 2, 'v43: Binary load restores heat_exchanger temp')
})
test('14. 跨桥导热', () => {
  // 14. v44 Heat Pipe Bugfixes (#1 compatible thermal targets, #2 cross-bridge disconnect sync, #3 bridge replaces heat_pipe)
  clearArea(22, 24, 14, 12)

  // 14a. Fix #1: Non-thermal machines (electrolyzer, gas_sep, storage, compressor, regulator, turbine) are NOT locked as thermal ports
  for (const badType of ['electrolyzer', 'gas_sep', 'storage', 'compressor', 'regulator', 'turbine']) {
    assert.strictEqual(
      canHeatConductTarget(badType),
      false,
      `v44 #1: ${badType} is not a direct thermal target`,
    )
  }
  const elTest = createBuilding('electrolyzer', 0)
  const gsTest = createBuilding('gas_sep', 0)
  const hpAdj = createBuilding('heat_pipe', 0)
  grid()[25][24] = elTest
  grid()[25][25] = hpAdj
  grid()[25][26] = gsTest
  assert.strictEqual(
    isHeatPortLockedDir(game, 24, 25, 1),
    false,
    'v44 #1: Electrolyzer facing heat_pipe is NOT locked as thermal',
  )
  assert.strictEqual(
    isHeatPortLockedDir(game, 26, 25, 3),
    false,
    'v44 #1: Gas separator facing heat_pipe is NOT locked as thermal',
  )
  domMap['portsCrossGrid'].children.length = 0
  selectCell(24, 25)
  renderPortsTabView(24, 25, elTest, true)
  assert.strictEqual(
    domMap['portsCrossGrid'].children.filter((c) => (c.innerHTML || '').includes('🔥导热')).length,
    0,
    'v44 #1: Electrolyzer UI shows 0 thermal-locked ports',
  )
  domMap['portsCrossGrid'].children.length = 0
  selectCell(26, 25)
  renderPortsTabView(26, 25, gsTest, true)
  assert.strictEqual(
    domMap['portsCrossGrid'].children.filter((c) => (c.innerHTML || '').includes('🔥导热')).length,
    0,
    'v44 #1: Gas separator UI shows 0 thermal-locked ports',
  )

  // 14b. Fix #2: Cross-bridge heat_pipe disconnect shows '邻侧断开' on opposite side and restores from either side
  const hpL = createBuilding('heat_pipe', 0)
  const brM = createBuilding('bridge', 0)
  const hpR = createBuilding('heat_pipe', 0)
  grid()[28][24] = hpL
  grid()[28][25] = brM
  grid()[28][26] = hpR
  hpL.closedMask = 1 << 1 // Close E(1) port on left heat_pipe facing bridge
  domMap['portsCrossGrid'].children.length = 0
  selectCell(26, 28)
  renderPortsTabView(26, 28, hpR, true)
  const rNodes = domMap['portsCrossGrid'].children
  const westBtn = rNodes.find((c) => (c.className || '').includes('dir-3'))
  assert.ok(
    westBtn && (westBtn.innerHTML || '').includes('邻侧断开'),
    'v44 #2: Right heat_pipe across bridge displays 邻侧断开 when left side is closed',
  )
  westBtn._listeners.click[0]()
  assert.strictEqual(
    hpL.closedMask & (1 << 1),
    0,
    'v44 #2: Clicking right side restores left closedMask across bridge',
  )
  assert.strictEqual(hpR.closedMask & (1 << 3), 0, 'v44 #2: Clicking right side does NOT close right side')

  // 14c. Fix #3: Bridge can replace heat_pipe on intersection, isolating perpendicular heat pipe networks
  const hpH1 = createBuilding('heat_pipe', 0)
  const hpCross = createBuilding('heat_pipe', 0)
  const hpH2 = createBuilding('heat_pipe', 0)
  const hpV1 = createBuilding('heat_pipe', 0)
  const hpV2 = createBuilding('heat_pipe', 0)
  grid()[32][24] = hpH1
  grid()[32][25] = hpCross
  grid()[32][26] = hpH2
  grid()[31][25] = hpV1
  grid()[33][25] = hpV2
  const replacedOk = placeAt(game, 25, 32, 'bridge', 0, true)
  assert.strictEqual(replacedOk, true, 'v44 #3: placeAt allows bridge to replace heat_pipe at intersection')
  assert.strictEqual(grid()[32][25].type, 'bridge', 'v44 #3: Intersection tile is now a bridge')
  hpH1.temp = 600
  hpH2.temp = 25
  hpV1.temp = 25
  hpV2.temp = 25
  for (let i = 0; i < 10; i++) {
    hpH1.temp = 600
    stepSimulation(game, 0.2)
  }
  assert.ok(
    hpH2.temp > 250,
    `v44 #3: Horizontal heat pipes conduct through bridge (got ${hpH2.temp.toFixed(1)}°C)`,
  )
  assert.ok(
    hpV1.temp < 30 && hpV2.temp < 30,
    `v44 #3: Perpendicular vertical heat pipes remain isolated (${hpV1.temp.toFixed(1)}°C, ${hpV2.temp.toFixed(1)}°C)`,
  )
})
test('15. 放置预览', () => {
  // 15. v45 Unified Preview & Placement Validation (evaluatePlacement === placeAt single source of truth)
  // 15a. Heat pipe on an ore tile: preview and actual placement both allow it
  let oreX = -1,
    oreY = -1
  for (let y = 0; y < 48 && oreX < 0; y++) {
    for (let x = 0; x < 48 && oreX < 0; x++) {
      if (getOre(game, x, y) && !grid()[y][x] && !isHub(game, x, y) && !getObstacle(game, x, y)) {
        oreX = x
        oreY = y
      }
    }
  }
  assert.ok(oreX >= 0, 'v45: Found open ore tile on map')
  const evOreHP = evaluatePlacement(game, oreX, oreY, 'heat_pipe')
  assert.strictEqual(
    evOreHP.ok,
    true,
    `v45: Preview allows heat_pipe on ore tile (got reason: ${evOreHP.reason})`,
  )
  assert.strictEqual(
    placeAt(game, oreX, oreY, 'heat_pipe', 0, true),
    true,
    'v45: placeAt places heat_pipe on ore tile',
  )

  // 15b. Manual bridge placement over existing heat_pipe: preview and actual placement both allow it
  const evBridgeOverHP = evaluatePlacement(game, oreX, oreY, 'bridge')
  assert.strictEqual(
    evBridgeOverHP.ok,
    true,
    `v45: Preview allows manual bridge over heat_pipe (got reason: ${evBridgeOverHP.reason})`,
  )
  assert.ok(
    (evBridgeOverHP.reason || '').includes('导热管'),
    `v45: Preview mentions 导热管 (got: ${evBridgeOverHP.reason})`,
  )
  assert.strictEqual(
    placeAt(game, oreX, oreY, 'bridge', 0, true),
    true,
    'v45: placeAt replaces heat_pipe with bridge',
  )
  assert.strictEqual(grid()[oreY][oreX].type, 'bridge', 'v45: Tile is now bridge')
})
test('16. 覆盖管道排液', () => {
  // 16. v46 Heat Pipe UI Compat Distinction + Plan A Bridge Fluid Evacuation & Preview Warning
  clearArea(22, 36, 12, 8)

  // 16a. Heat pipe port bar separates switch-open from actual thermal connection (🔥导热 / 不导热 / 待接)
  const elNb = createBuilding('electrolyzer', 0)
  const hpMid = createBuilding('heat_pipe', 0)
  const tkNb = createBuilding('tank', 0)
  grid()[38][24] = elNb // W(3) incompatible
  grid()[38][25] = hpMid // center
  grid()[38][26] = tkNb // E(1) compatible
  // N(0) & S(2) empty -> 待接
  domMap['portsCrossGrid'].children.length = 0
  selectCell(25, 38)
  renderPortsTabView(25, 38, hpMid, true)
  const hpNodes = domMap['portsCrossGrid'].children
  const hpW = hpNodes.find((c) => (c.className || '').includes('dir-3'))
  const hpE = hpNodes.find((c) => (c.className || '').includes('dir-1'))
  const hpN = hpNodes.find((c) => (c.className || '').includes('dir-0'))
  assert.ok(
    hpW && (hpW.innerHTML || '').includes('不导热') && !(hpW.innerHTML || '').includes('🔥导热'),
    'v46 #1: Heat pipe facing electrolyzer shows 不导热',
  )
  assert.ok(hpE && (hpE.innerHTML || '').includes('🔥导热'), 'v46 #1: Heat pipe facing tank shows 🔥导热')
  assert.ok(hpN && (hpN.innerHTML || '').includes('待接'), 'v46 #1: Heat pipe facing empty tile shows 待接')

  // 16b. Bridge replacing a pipe with 7L water: preview warns + Plan A evacuates water into adjacent connected pipe
  const pLeft = createBuilding('pipe', 0)
  const pMid = createBuilding('pipe', 0)
  const pRight = createBuilding('pipe', 0)
  pMid.fluids = { water: 7.0 }
  pMid.fluidType = 'water'
  pMid.volL = 7.0
  pMid.temp = 45
  grid()[41][24] = pLeft
  grid()[41][25] = pMid
  grid()[41][26] = pRight

  const evBrWater = evaluatePlacement(game, 25, 41, 'bridge')
  assert.strictEqual(evBrWater.ok, true, 'v46 #2: Bridge over filled pipe is allowed')
  assert.ok(
    (evBrWater.reason || '').includes('7.0L'),
    `v46 #2: Preview warns about 7.0L fluid (got: ${evBrWater.reason})`,
  )

  assert.strictEqual(placeAt(game, 25, 41, 'bridge', 0, true), true, 'v46 #2: Bridge replaces filled pipe')
  const totalSavedWater = (pLeft.fluids.water || 0) + (pRight.fluids.water || 0)
  assert.ok(
    Math.abs(totalSavedWater - 7.0) < 0.05,
    `v46 #2: Plan A evacuated all 7.0L water into adjacent pipes (preserved ${totalSavedWater.toFixed(2)}L)`,
  )
})
test('17. 热腔气体堵塞', () => {
  // 17. v47 Thermal Chamber Gas Pass-Through Whitelist Guard + Legacy Deadlock Auto-Unblock + v46 Save Compat
  clearArea(22, 36, 12, 8)

  // 17a. CO arrives BEFORE FeO while the only gas outlet is filtered to CO2 -> CO must stay in gasesIn, never block gasOutBuf
  const sm17 = createBuilding('smelter', 0)
  sm17.chamberTemp = 950
  sm17.targetTempC = 950
  sm17.powered = true
  sm17.powerRatio = 1
  sm17.gasesIn = { co: 3000 }
  sm17.gasOutBuf = {}
  sm17.solidOutMask = 1
  sm17.gasOutMask = 8 // N solid, W gas
  setPortFilterList(sm17, 0, ['iron_ingot'])
  setPortFilterList(sm17, 3, ['co2'])
  const st17 = createBuilding('storage', 0)
  st17.outPaused = true
  const hpOut17 = createBuilding('hp_pipe', 3)
  grid()[39][25] = sm17
  grid()[38][25] = st17
  grid()[39][24] = hpOut17

  for (let i = 0; i < 30; i++) {
    sm17.chamberTemp = 950
    stepSimulation(game, 0.2)
  }
  assert.strictEqual(sm17.gasOutBuf.co || 0, 0, 'v47 #1a: Un-exportable CO must not be dumped into gasOutBuf')
  assert.ok((sm17.gasesIn.co || 0) > 2900, 'v47 #1a: CO remains in gasesIn ready for reaction')

  // Now feed FeO -> feo_co_reduction starts and outputs iron_ingot + co2
  sm17.solids = [
    { type: 'feo', temp: 950 },
    { type: 'feo', temp: 950 },
    { type: 'feo', temp: 950 },
    { type: 'feo', temp: 950 },
  ]
  for (let i = 0; i < 25; i++) {
    sm17.chamberTemp = 950
    stepSimulation(game, 0.2)
  }
  assert.ok(
    st17.items.some((it) => it.type === 'iron_ingot'),
    'v47 #1a: FeO + CO reacts and outputs iron_ingot',
  )
  assert.ok((hpOut17.fluids.co2 || 0) > 50, 'v47 #1a: CO2 byproduct exports cleanly through filtered W port')

  // 17b. Pre-existing v46 deadlocked chamber (gasOutBuf.co = 18700 >= gasOutBlock) auto-unblocks and consumes gasOutBuf.co first
  clearArea(22, 36, 12, 8)
  const smLegacy = createBuilding('smelter', 0)
  smLegacy.chamberTemp = 950
  smLegacy.targetTempC = 950
  smLegacy.powered = true
  smLegacy.powerRatio = 1
  smLegacy.gasesIn = { co: 3600 }
  smLegacy.gasOutBuf = { co: 18700 }
  smLegacy.solids = Array.from({ length: 8 }, () => ({ type: 'feo', temp: 950 }))
  smLegacy.solidOutMask = 1
  smLegacy.gasOutMask = 8
  setPortFilterList(smLegacy, 0, ['iron_ingot'])
  setPortFilterList(smLegacy, 3, ['co2'])
  const stLeg = createBuilding('storage', 0)
  stLeg.outPaused = true
  const hpLeg = createBuilding('hp_pipe', 3)
  grid()[39][25] = smLegacy
  grid()[38][25] = stLeg
  grid()[39][24] = hpLeg

  for (let i = 0; i < 25; i++) {
    smLegacy.chamberTemp = 950
    stepSimulation(game, 0.2)
  }
  assert.ok(
    (smLegacy.gasOutBuf.co || 0) < 18700,
    `v47 #1b: Legacy gasOutBuf.co drained by reaction (now ${(smLegacy.gasOutBuf.co || 0).toFixed(1)})`,
  )
  assert.ok(
    stLeg.items.some((it) => it.type === 'iron_ingot'),
    'v47 #1b: Legacy deadlocked chamber auto-unblocks and outputs iron_ingot',
  )
  assert.ok((hpLeg.fluids.co2 || 0) > 50, 'v47 #1b: Legacy chamber exports CO2 cleanly')
})
test('18. 液态产物观察', () => {
  // 18. v48 Thermal Chamber Liquid/Molten Output Display (Observe Canvas + Header Status)
  clearArea(22, 34, 6, 6)
  const sm18 = createBuilding('smelter', 0)
  sm18.chamberTemp = 1749
  sm18.targetTempC = 1750
  sm18.powered = true
  sm18.powerRatio = 1
  sm18.solids = []
  sm18.gasesIn = {}
  sm18.gasOutBuf = {}
  sm18.liqOutBuf = { molten_iron: 25 }
  grid()[35][24] = sm18
  selectCell(24, 35)
  updateInspectorStatusOnly()
  const hdrTxt18 = domMap['inspStatus'].textContent || ''
  assert.ok(
    hdrTxt18.includes('25.0L') && !hdrTxt18.includes('空腔'),
    `v48: Header shows molten iron instead of 空腔 (got: ${hdrTxt18})`,
  )

  const drawnTexts18 = []
  const mockCtx18 = new Proxy(
    {},
    {
      get(_, prop) {
        if (prop === 'fillText') return (txt) => drawnTexts18.push(String(txt))
        if (prop === 'measureText') return () => ({ width: 20 })
        if (prop === 'createLinearGradient' || prop === 'createRadialGradient')
          return () => ({ addColorStop() {} })
        return () => {}
      },
    },
  )
  const mockFooter18 = { innerHTML: '' }
  drawGenericBuildingObserve(mockCtx18, 360, 220, mockFooter18, sm18, 24, 35, 1.0)
  assert.ok(
    drawnTexts18.some((t) => t.includes('熔融金属液')),
    `v48: Observe canvas draws 熔融金属液 callout (texts: ${drawnTexts18.join(' | ')})`,
  )
  assert.ok(
    drawnTexts18.some((t) => t.includes('25.0 L')),
    `v48: Observe canvas draws 25.0 L volume (texts: ${drawnTexts18.join(' | ')})`,
  )
  assert.ok(drawnTexts18.includes('2000'), 'v48: High-temp thermometer auto-scales to 2000°C')
})
test('19. 铸造与传送带相变', () => {
  // 19. v49 Unified Belt-Caster Connection + Passive Thermodynamic Caster (Generic meltC) + Exposed Belt Item Thermals
  clearArea(22, 34, 14, 10)

  // 19a. Unified canBuildingOutputSolidToDir -> getBeltInputs connects to caster directly & across bridge
  const caConn = createBuilding('caster', 1) // outputs E(1)
  const beltDir = createBuilding('belt', 1)
  const brConn = createBuilding('bridge', 0)
  const beltFar = createBuilding('belt', 1)
  grid()[36][24] = caConn
  grid()[36][25] = beltDir
  assert.ok(
    getBeltInputs(game, 25, 36).includes(3),
    'v49 #1: Direct belt east of E-facing caster connects from W(3)',
  )
  grid()[36][25] = brConn
  grid()[36][26] = beltFar
  assert.ok(
    getBeltInputs(game, 26, 36).includes(3),
    'v49 #1: Belt across bridge from E-facing caster connects from W(3)',
  )

  // 19b. Passive thermodynamic caster: heat transfers to caster body, real demold temp, generic meltC
  clearArea(22, 34, 14, 10)
  const caIron = createBuilding('caster', 1)
  caIron.powered = true
  caIron.powerRatio = 1
  caIron.temp = 25
  caIron.inFluids = { molten_iron: 3.0 }
  caIron.inTemp = 1650
  const stIron = createBuilding('storage', 1)
  stIron.outPaused = true
  grid()[36][24] = caIron
  grid()[36][25] = stIron

  for (let i = 0; i < 30; i++) stepSimulation(game, 0.2) // 6s
  assert.ok(
    caIron.temp > 200,
    `v49 #2: Molten iron heats caster body instead of vanishing (body=${caIron.temp.toFixed(1)}°C)`,
  )
  assert.strictEqual(stIron.items.length, 1, 'v49 #2: Molten iron solidifies below 1538°C and outputs gear')
  assert.ok(
    stIron.items[0].temp > 300,
    `v49 #2: Demolded iron gear retains real physical temp instead of hardcoded 120°C (got ${stIron.items[0].temp.toFixed(1)}°C)`,
  )

  // 19c. Room-temp water in 25°C caster does NOT freeze into ice (meltC = 0°C); freezing works once body < 0°C
  const caWater = createBuilding('caster', 1)
  caWater.powered = true
  caWater.powerRatio = 1
  caWater.temp = 25
  caWater.inFluids = { water: 3.0 }
  caWater.inTemp = 25
  const stWater = createBuilding('storage', 1)
  stWater.outPaused = true
  grid()[39][24] = caWater
  grid()[39][25] = stWater

  for (let i = 0; i < 30; i++) stepSimulation(game, 0.2) // 6s at 25°C
  assert.strictEqual(stWater.items.length, 0, 'v49 #3: Room-temp water must NOT magically freeze into ice')
  assert.strictEqual(caWater.crafting, true, 'v49 #3: Water stays liquid in mold waiting to cool <= 0°C')

  // Cool caster body below 0°C (e.g. -25°C) -> water freezes via the exact same generic meltC rule!
  for (let i = 0; i < 25 && stWater.items.length === 0; i++) {
    caWater.temp = -25
    stepSimulation(game, 0.2)
  }
  assert.strictEqual(stWater.items.length, 1, 'v49 #3: Cooled caster freezes water via generic meltC <= 0°C')
  assert.ok(
    stWater.items[0].temp <= 0.5,
    `v49 #3: Frozen ice gear demolds at <= 0°C (got ${stWater.items[0].temp.toFixed(1)}°C)`,
  )

  // 19d. Exposed belt item air heat exchange & generic meltC melting
  clearArea(22, 34, 14, 10)
  const bHot = createBuilding('belt', 1)
  bHot.item = { type: 'iron_ingot', temp: 900, progress: 0, fromDir: 3, moved: false }
  const bBlock = createBuilding('storage', 1)
  bBlock.outPaused = true
  bBlock.closedMask = 15 // hold item on belt
  grid()[36][24] = bHot
  grid()[36][25] = bBlock
  const envBefore = getEnvTemp(game, 24, 36)
  for (let i = 0; i < 15; i++) stepSimulation(game, 0.2)
  assert.ok(
    bHot.item && bHot.item.temp < 800,
    `v49 #4: Hot item cools in air (now ${bHot.item?.temp?.toFixed(1)}°C)`,
  )
  assert.ok(
    getEnvTemp(game, 24, 36) > envBefore + 0.3,
    `v49 #4: Hot item warms surrounding air (${envBefore.toFixed(1)} -> ${getEnvTemp(game, 24, 36).toFixed(1)}°C)`,
  )

  const bIce = createBuilding('belt', 1)
  const iceMat = buildCastMaterial({ water: 3.0 }, 'gear')
  bIce.item = { type: 'gear', temp: -5, mat: iceMat, progress: 0, fromDir: 3, moved: false }
  grid()[38][24] = bIce
  grid()[38][25] = bBlock
  for (let i = 0; i < 60; i++) stepSimulation(game, 0.2) // 12s in ~25°C air -> warms > 0°C and melts
  assert.strictEqual(bIce.item, null, 'v49 #4: Exposed ice gear (meltC=0°C) melts away on warm belt')
})
test('20. 风冷换热', () => {
  // 20. v50 Heat Exchanger Liquid Flow-Through + Wind-Speed Driven Emergent Cooling (Caster -> HeatPipe -> HX <- 4x Blower)
  clearArea(22, 34, 16, 12)

  // 20a. Hot water flows through heat_exchanger into downstream pipe and cools rapidly via liquid-air exchange
  const pIn20 = createBuilding('pipe', 0)
  pIn20.fluids = { water: 9.0 }
  pIn20.fluidType = 'water'
  pIn20.volL = 9.0
  pIn20.temp = 95
  const hxLiq = createBuilding('heat_exchanger', 0)
  hxLiq.temp = 25
  const pOut20 = createBuilding('pipe', 0)
  grid()[35][24] = pIn20
  grid()[35][25] = hxLiq
  grid()[35][26] = pOut20

  for (let i = 0; i < 20; i++) stepSimulation(game, 0.2) // 4s
  assert.ok(
    (pOut20.fluids.water || 0) > 1.0,
    `v50 #1: Liquid flows through heat_exchanger to downstream pipe (got ${(pOut20.fluids.water || 0).toFixed(2)}L)`,
  )
  assert.ok(
    pOut20.temp < 65,
    `v50 #1: Hot water cooled rapidly through heat_exchanger (exit temp ${pOut20.temp.toFixed(1)}°C)`,
  )

  // 20b. Emergent chain: Caster -> HeatPipe -> HeatExchanger <- 4x Intake Blower (purely via wind speed field!)
  clearArea(22, 34, 16, 12)
  // Setup A (no blower) at y=36
  const caA = createBuilding('caster', 3)
  caA.temp = 500
  const hpA = createBuilding('heat_pipe', 0)
  hpA.temp = 250
  const hxA = createBuilding('heat_exchanger', 0)
  hxA.temp = 200
  grid()[36][24] = caA
  grid()[36][25] = hpA
  grid()[36][26] = hxA

  // Setup B (identical, except 4x blower blowing W(3) across hxB) at y=42
  const caB = createBuilding('caster', 3)
  caB.temp = 500
  const hpB = createBuilding('heat_pipe', 0)
  hpB.temp = 250
  const hxB = createBuilding('heat_exchanger', 0)
  hxB.temp = 200
  const ikB = createBuilding('intake', 3) // blows West onto (26,42)
  ikB.blowMode = 'env'
  ikB.targetRpm = 4800
  ikB.speedMult = 4
  ikB.powered = true
  ikB.powerRatio = 1
  grid()[42][24] = caB
  grid()[42][25] = hpB
  grid()[42][26] = hxB
  grid()[42][27] = ikB

  assert.ok(
    getBuildingPowerDemand(ikB) > 50,
    `v50 #2: 4x blower scales power demand (got ${getBuildingPowerDemand(ikB)}kW)`,
  )

  for (let i = 0; i < 25; i++) stepSimulation(game, 0.2) // 5s
  assert.ok(
    getEnvWindSpeed(game, 26, 42) > 1.2,
    `v50 #2: 4x blower establishes high local wind speed at HX (got ${getEnvWindSpeed(game, 26, 42).toFixed(2)})`,
  )
  assert.strictEqual(getEnvWindSpeed(game, 26, 36), 0, 'v50 #2: Control HX has zero wind')
  assert.ok(
    hxB.temp < hxA.temp - 20,
    `v50 #3: Wind-blown HX cools much faster (${hxB.temp.toFixed(1)}°C vs control ${hxA.temp.toFixed(1)}°C)`,
  )
  assert.ok(
    caB.temp < caA.temp - 10,
    `v50 #3: Emergent chain cools caster significantly faster (${caB.temp.toFixed(1)}°C vs control ${caA.temp.toFixed(1)}°C)`,
  )
})
test('21. 精确控制与统计', () => {
  // ===== Suite 21: v51 UX & Precision Controls (RPM/Temp/BackPress/Valve Sliders, Equation Port Filters, GasSep Ports, Assembler Fix) =====
  clearArea(22, 34, 16, 12)

  // 21a. Assembler placement & inspector status (no ReferenceError: rec is not defined)
  const asm21 = createBuilding('assembler', 1, 'circuit')
  grid()[35][24] = asm21
  selectCell(24, 35)
  updateInspector()
  updateInspectorStatusOnly()
  assert.ok(domMap.inspStatus.textContent.length > 0, 'v51 #6: Assembler inspector shows a status')

  // 21b. Intake RPM precision + efficiency scaling + stats metrics (flow & rpm)
  const ik21 = createBuilding('intake', 1)
  ik21.blowMode = 'env'
  ik21.targetRpm = 3000
  ik21.powered = true
  ik21.powerRatio = 0.5
  grid()[37][24] = ik21
  for (let i = 0; i < 15; i++) stepSimulation(game, 0.2)
  assert.ok(
    ik21.actualRpm > 1350 && ik21.actualRpm < 1650,
    `v51 #1: Intake actualRpm reflects 50% efficiency (~1500 RPM, got ${ik21.actualRpm.toFixed(0)})`,
  )
  assert.ok(ik21.lastFlowSLs > 100, `v51 #1: Intake tracks live airflow SL/s (got ${ik21.lastFlowSLs})`)
  const ikSnap = captureBuildingSnapshot(game, ik21)
  assert.ok(
    typeof ikSnap.rpm === 'number' &&
      ikSnap.rpm > 1300 &&
      typeof ikSnap.flow === 'number' &&
      ikSnap.flow > 100,
    'v51 #1: Intake telemetry captures rpm & flow',
  )
  const ikMetrics = getStatsMetricsForBuilding(ik21)
  assert.ok(
    ikMetrics.some((m) => m.id === 'flow' && m.chart === 'line'),
    'v51 #1: Intake stats include 进风量 line chart',
  )
  assert.ok(
    ikMetrics.some((m) => m.id === 'rpm' && m.chart === 'line'),
    'v51 #1: Intake stats include 转速 line chart',
  )

  // 21c. Electric furnace temperature & backpressure affected by machine efficiency
  const sm21 = createBuilding('smelter', 1)
  sm21.targetTempC = 1000
  sm21.backPressBar = 10
  sm21.powered = true
  sm21.powerRatio = 0.6
  grid()[39][24] = sm21
  stepSimulation(game, 0.2)
  assert.ok(
    sm21.effectiveTargetTempC < 700 && sm21.effectiveTargetTempC > 550,
    `v51 #4: Smelter effectiveTargetTempC scaled by 60% power (got ${sm21.effectiveTargetTempC}°C)`,
  )
  assert.ok(
    sm21.effectiveBackPressBar >= 5.5 && sm21.effectiveBackPressBar <= 6.5,
    `v51 #3: Smelter effectiveBackPressBar scaled by 60% power (got ${sm21.effectiveBackPressBar}bar)`,
  )

  // 21d. Gas separator port-based gas-only filtering
  clearArea(22, 41, 10, 5)
  const pInGs = createBuilding('pipe', 0)
  pInGs.fluids = { co: 200, co2: 200, o2: 200 }
  syncLegacyFluidFields(pInGs)
  const gs21 = createBuilding('gas_sep', 1)
  gs21.powered = true
  gs21.powerRatio = 1
  gs21.outMask = (1 << 1) | (1 << 2) // Right(1)=filtered CO, Down(2)=unfiltered residual
  setPortFilterList(gs21, 1, ['co'])
  setPortFilterList(gs21, 2, [])
  const pOutPure = createBuilding('pipe', 0)
  const pOutRest = createBuilding('pipe', 0)
  grid()[42][23] = pInGs
  grid()[42][24] = gs21
  grid()[42][25] = pOutPure
  grid()[43][24] = pOutRest
  for (let i = 0; i < 10; i++) stepSimulation(game, 0.2)
  assert.ok(
    (pOutPure.fluids.co || 0) > 20 && !(pOutPure.fluids.co2 > 0.1) && !(pOutPure.fluids.o2 > 0.1),
    'v51 #5: Gas separator port filter outputs ONLY CO on Right port',
  )
  assert.ok(
    (pOutRest.fluids.co2 || 0) > 10 && (pOutRest.fluids.o2 || 0) > 10 && !(pOutRest.fluids.co > 0.1),
    'v51 #5: Unfiltered port outputs residual gases (CO2 + O2) without CO',
  )

  // 21e. Equation-driven port filter recommendation
  const chEq = createBuilding('smelter', 1)
  chEq.solids = [
    { type: 'iron_ore', temp: 25 },
    { type: 'coal', temp: 25 },
  ]
  grid()[41][28] = chEq
  const recSolids = getSmartRecommendedKeys(game, 28, 41, chEq, 'solid')
  assert.ok(
    recSolids.includes('iron_ore') && recSolids.includes('iron_ingot'),
    `v51 #2: Recommended solids come from matched equation (got ${recSolids.join(',')})`,
  )
  assert.ok(
    !recSolids.includes('circuit') && !recSolids.includes('core'),
    'v51 #2: Unrelated non-equation items excluded from primary list',
  )
})
test('22. 换热器流体隔离', () => {
  // ===== Suite 22: Heat Exchanger Gas Flow, Per-Port Fluid Isolation & Fluid-Air Heat Exchange =====
  clearArea(22, 34, 16, 12)
  const sumFluids = (m) => Object.values(m || {}).reduce((a, v) => a + (v > 0 ? v : 0), 0)

  // 22a. Regulator -> Valve -> Heat Exchanger -> Pipe -> Vent (with North Caster in heat-only mode)
  // Layout: (26,41) hp_tank -> (26,40) regulator(dir=0) -> (26,39) valve(dir=0) -> (26,38) heat_exchanger -> (27,38) pipe -> (28,38) vent
  //         and (26,37) caster directly North of heat_exchanger, isolated from fluid via fluidClosedMask = (1 << 0)
  const hp22 = createBuilding('hp_tank', 0)
  hp22.fluids = { o2: 15000 }
  hp22.fluidTemp = 25
  hp22.temp = 25
  syncLegacyFluidFields(hp22)
  const reg22 = createBuilding('regulator', 0) // North
  reg22.powered = true
  reg22.powerRatio = 1
  const vlv22 = createBuilding('valve', 0) // North
  vlv22.open = true
  vlv22.opening = 100
  const hx22 = createBuilding('heat_exchanger', 0)
  hx22.temp = 25
  hx22.fluidTemp = 25
  hx22.fluidClosedMask = 1 << 0 // North side: heat-only (disconnect fluid from caster)
  const p22 = createBuilding('pipe', 0)
  const vnt22 = createBuilding('vent', 1)
  const ca22 = createBuilding('caster', 1)
  ca22.temp = 25

  grid()[41][26] = hp22
  grid()[40][26] = reg22
  grid()[39][26] = vlv22
  grid()[38][26] = hx22
  grid()[38][27] = p22
  grid()[38][28] = vnt22
  grid()[37][26] = ca22

  let sawVenting = false
  let sawHxGas = false
  for (let i = 0; i < 40; i++) {
    stepSimulation(game, 0.2)
    if (vnt22.venting && (vnt22.ventRate || 0) > 1) sawVenting = true
    if ((hx22.fluids?.o2 || 0) > 1) sawHxGas = true
  }
  assert.ok(sawHxGas, 'Suite 22a: Low-pressure gas flows into heat_exchanger from regulator->valve')
  assert.ok(sawVenting, 'Suite 22a: Gas flows through heat_exchanger -> pipe -> vent without clogging')
  assert.ok(
    hx22.temp < 18,
    `Suite 22a: Cold expanded gas cools heat_exchanger core (got ${hx22.temp.toFixed(1)}°C)`,
  )
  assert.ok(
    ca22.temp < 23.5,
    `Suite 22a: North caster cools via heat-only conduction (got ${ca22.temp.toFixed(1)}°C)`,
  )
  assert.strictEqual(
    sumFluids(ca22.inFluids),
    0,
    'Suite 22a: Zero gas leaks into caster across heat-only port',
  )
  assert.ok(
    getEnvTemp(game, 26, 38) < 24.5,
    `Suite 22a: Cold fluid in heat_exchanger cools surrounding air (envTemp=${getEnvTemp(game, 26, 38).toFixed(2)}°C)`,
  )

  // 22b. Liquid isolation & hot-fluid-to-air heat exchange
  clearArea(30, 34, 8, 8)
  const hxLiq22 = createBuilding('heat_exchanger', 0)
  hxLiq22.fluids = { water: 40 }
  hxLiq22.fluidTemp = 95
  hxLiq22.temp = 95
  syncLegacyFluidFields(hxLiq22)
  hxLiq22.fluidClosedMask = 1 << 0 // North port: heat-only
  const caLiq22 = createBuilding('caster', 1)
  caLiq22.temp = 25
  grid()[38][33] = hxLiq22
  grid()[37][33] = caLiq22

  for (let i = 0; i < 25; i++) stepSimulation(game, 0.2)
  assert.strictEqual(
    sumFluids(caLiq22.inFluids),
    0,
    'Suite 22b: Water inside HX does NOT leak into North caster when fluidClosedMask blocks North',
  )
  assert.ok(
    caLiq22.temp > 30,
    `Suite 22b: Heat still conducts from HX to North caster in heat-only mode (got ${caLiq22.temp.toFixed(1)}°C)`,
  )
  assert.ok(
    getEnvTemp(game, 33, 38) > 26,
    `Suite 22b: Hot liquid in HX heats surrounding outside air (envTemp=${getEnvTemp(game, 33, 38).toFixed(2)}°C)`,
  )

  // 22c. Save/load preserves heat_exchanger closedMask & fluidClosedMask
  hxLiq22.closedMask = 1 << 2 // South fully closed
  saveGame(game)
  loadGame(game)
  const hxReloaded = grid()[38][33]
  assert.strictEqual(hxReloaded.fluidClosedMask, 1 << 0, 'Suite 22c: HX fluidClosedMask survives save/load')
  assert.strictEqual(hxReloaded.closedMask, 1 << 2, 'Suite 22c: HX closedMask survives save/load')
})
test('23. 低温液体流速', () => {
  // ===== Suite 23: Regular Liquid Sub-Zero / Sub-Melt Semi-Solidified Sluggish Flow =====
  clearArea(22, 34, 16, 12)

  // 23a. Water at -5°C (below meltC=0°C) vs warm control water at 25°C
  const pColdIn = createBuilding('insulated_pipe', 0)
  pColdIn.fluids = { water: 9.0 }
  pColdIn.temp = -5
  syncLegacyFluidFields(pColdIn)
  const pColdOut = createBuilding('insulated_pipe', 0)
  pColdOut.temp = -5

  const pWarmIn = createBuilding('insulated_pipe', 0)
  pWarmIn.fluids = { water: 9.0 }
  pWarmIn.temp = 25
  syncLegacyFluidFields(pWarmIn)
  const pWarmOut = createBuilding('insulated_pipe', 0)
  pWarmOut.temp = 25

  // 23b. Sulfuric acid (meltC=10°C) at 5°C (below 10°C) triggers semi-solidified sluggish flow
  const pAcidIn = createBuilding('insulated_pipe', 0)
  pAcidIn.fluids = { h2so4: 9.0 }
  pAcidIn.temp = 5
  syncLegacyFluidFields(pAcidIn)
  const pAcidOut = createBuilding('insulated_pipe', 0)
  pAcidOut.temp = 5

  grid()[35][24] = pColdIn
  grid()[35][25] = pColdOut
  grid()[37][24] = pWarmIn
  grid()[37][25] = pWarmOut
  grid()[39][24] = pAcidIn
  grid()[39][25] = pAcidOut

  stepSimulation(game, 0.2)

  assert.strictEqual(pColdIn.solidifiedWarn, true, 'Suite 23a: Sub-zero water pipe flags solidifiedWarn')
  assert.strictEqual(pWarmIn.solidifiedWarn, false, 'Suite 23a: Warm water pipe has no solidifiedWarn')
  assert.strictEqual(pAcidIn.solidifiedWarn, true, 'Suite 23b: H2SO4 below 10°C flags solidifiedWarn')
  assert.ok(
    (pColdOut.fluids?.water || 0) > 0.05,
    `Suite 23a: Sub-zero water still flows slowly (not completely frozen, got ${(pColdOut.fluids?.water || 0).toFixed(3)}L)`,
  )
  assert.ok(
    (pColdOut.fluids?.water || 0) < (pWarmOut.fluids?.water || 0) * 0.25,
    `Suite 23a: Sub-zero water flows much slower than warm water (${(pColdOut.fluids?.water || 0).toFixed(3)}L vs ${(pWarmOut.fluids?.water || 0).toFixed(3)}L)`,
  )
  assert.ok(
    (pAcidOut.fluids?.h2so4 || 0) > 0.05 &&
      (pAcidOut.fluids?.h2so4 || 0) < (pWarmOut.fluids?.water || 0) * 0.25,
    `Suite 23b: H2SO4 at 5°C flows sluggishly (${(pAcidOut.fluids?.h2so4 || 0).toFixed(3)}L)`,
  )

  // Re-warming restores normal flow and clears warning
  pColdIn.temp = 15
  stepSimulation(game, 0.2)
  assert.strictEqual(
    pColdIn.solidifiedWarn,
    false,
    'Suite 23c: Warming water above 0°C clears solidifiedWarn',
  )
})
test('24. 统一物性与合金存档', async () => {
  // ===== Suite 24: v1 Unified Substance Engine, Real-Time Phase, Arbitrary Material Casting & compPalette Save String =====
  assert.strictEqual(GAME_VERSION, 1, 'Suite 24a: GAME_VERSION reset cleanly to v1')
  assert.strictEqual(SAVE_KEY, 'pocket_factory_v1', 'Suite 24a: SAVE_KEY reset cleanly to pocket_factory_v1')

  // 24b. Real-time Kelvin phase checks across metals, water, and SO2 (no static solid/liquid/gas lock)
  assert.strictEqual(getSubstancePhase('fe', cToK(25), 1.01325), 'solid', 'Suite 24b: Fe at 25°C is solid')
  assert.strictEqual(
    getSubstancePhase('fe', cToK(1600), 1.01325),
    'liquid',
    'Suite 24b: Fe at 1600°C is liquid',
  )
  assert.strictEqual(getSubstancePhase('fe', cToK(3000), 1.01325), 'gas', 'Suite 24b: Fe at 3000°C is gas')
  assert.strictEqual(getSubstancePhase('h2o', cToK(-5), 1.01325), 'solid', 'Suite 24b: H2O at -5°C is solid')
  assert.strictEqual(
    getSubstancePhase('h2o', cToK(25), 1.01325),
    'liquid',
    'Suite 24b: H2O at 25°C is liquid',
  )
  assert.strictEqual(getSubstancePhase('h2o', cToK(120), 1.01325), 'gas', 'Suite 24b: H2O at 120°C is gas')
  assert.strictEqual(getSubstancePhase('so2', cToK(25), 1.01325), 'gas', 'Suite 24b: SO2 at 25°C is gas')
  assert.strictEqual(
    getSubstancePhase('so2', cToK(-20), 1.01325),
    'liquid',
    'Suite 24b: SO2 at -20°C is liquid',
  )
  assert.strictEqual(
    getSubstancePhase('so2', cToK(-80), 1.01325),
    'solid',
    'Suite 24b: SO2 at -80°C is solid',
  )

  // 24c. Arbitrary unconfigured material casting: SO2 gear ("二氧化硫齿轮")
  const so2GearMat = buildCastMaterial({ so2: 1 }, 'gear')
  assert.strictEqual(
    so2GearMat.fullName,
    '二氧化硫齿轮',
    `Suite 24c: Unconfigured SO2 gear auto-named via template (got ${so2GearMat.fullName})`,
  )
  assert.ok(
    so2GearMat.meltC <= -70 && so2GearMat.meltC >= -75,
    `Suite 24c: SO2 gear meltC ~ -73°C (got ${so2GearMat.meltC}°C)`,
  )
  assert.ok(so2GearMat.tags.includes('cryogenic'), 'Suite 24c: SO2 gear auto-derives cryogenic tag')

  // End-to-end caster test: cooled SO2 pipe feeds caster -> solidifies into 二氧化硫齿轮 on output belt!
  let y24 = 4
  for (let ty = 4; ty < 42; ty++) {
    let ok = true
    for (let tx = 4; tx <= 10; tx++) {
      if (
        getObstacle(game, tx, ty) ||
        isHub(game, tx, ty) ||
        getObstacle(game, tx, ty + 2) ||
        isHub(game, tx, ty + 2)
      ) {
        ok = false
        break
      }
    }
    if (ok) {
      y24 = ty
      break
    }
  }
  clearArea(4, y24, 8, 4)
  const pSo2 = createBuilding('insulated_pipe', 0)
  pSo2.fluids = { so2: 600 }
  pSo2.temp = -25
  syncLegacyFluidFields(pSo2)
  const caSo2 = createBuilding('caster', 1) // outputs East to (6, y24)
  caSo2.temp = -90
  caSo2.powered = true
  caSo2.powerRatio = 1
  const bOutSo2 = createBuilding('belt', 1)
  grid()[y24][4] = pSo2
  grid()[y24][5] = caSo2
  grid()[y24][6] = bOutSo2
  for (let i = 0; i < 60; i++) {
    caSo2.temp = -90 // maintain cryogenic cooling
    stepSimulation(game, 0.2)
    if (bOutSo2.item) break
  }
  assert.ok(
    bOutSo2.item && bOutSo2.item.mat && bOutSo2.item.mat.fullName === '二氧化硫齿轮',
    `Suite 24c: Caster produces 二氧化硫齿轮 from cooled SO2 (got ${bOutSo2.item?.mat?.fullName})`,
  )

  // 24d. Generic attribute-predicate mission matching (Stage 4 uses entity_match, not solid_alloy/solid_ice)
  game.progress.stageIndex = 3
  game.progress.stageProg = {} // Stage 4
  const st4 = getCurrentStageSpec(game)
  assert.ok(
    st4.goals.every((g) => g.kind !== 'solid_alloy' && g.kind !== 'solid_ice'),
    'Suite 24d: Stage 4 has zero hardcoded solid_alloy/solid_ice goals',
  )
  assert.ok(
    st4.goals.some((g) => g.kind === 'entity_match' && g.form === 'gear'),
    'Suite 24d: Stage 4 uses generic entity_match gear goals',
  )
  // Delivering SO2 gear satisfies "any gear" but NOT "high-strength refractory gear"
  recordStageSolidDelivery(game, 'gear', so2GearMat)
  assert.strictEqual(
    game.progress.stageProg.s4_gear_any,
    1,
    'Suite 24d: SO2 gear counts toward generic gear goal',
  )
  assert.ok(
    !game.progress.stageProg.s4_gear_high,
    'Suite 24d: SO2 gear does NOT satisfy meltC>=1000 & strength>=70 goal',
  )
  // Delivering Fe gear satisfies BOTH
  const feGearMat = buildCastMaterial({ fe: 1 }, 'gear')
  recordStageSolidDelivery(game, 'gear', feGearMat)
  assert.strictEqual(
    game.progress.stageProg.s4_gear_any,
    2,
    'Suite 24d: Fe gear counts toward generic gear goal',
  )
  assert.strictEqual(
    game.progress.stageProg.s4_gear_high,
    1,
    'Suite 24d: Fe gear (meltC=1538, strength=78) satisfies refractory high-strength goal',
  )

  // 24e. Full v1 binary save string round-trip with compPalette deduplication
  const hxSave = createBuilding('heat_exchanger', 0)
  hxSave.temp = -15
  hxSave.closedMask = 1 << 2
  hxSave.fluidClosedMask = 1 << 0
  hxSave.fluids = { o2: 240 }
  syncLegacyFluidFields(hxSave)
  const ikSave = createBuilding('intake', 1)
  ikSave.blowMode = 'env'
  ikSave.targetRpm = 3450
  ikSave.speedMult = 3450 / 1200
  const vlvSave = createBuilding('valve', 1)
  vlvSave.open = true
  vlvSave.flowRate = 0.37
  const bAlloy = createBuilding('belt', 1)
  bAlloy.item = {
    type: 'gear',
    temp: 85,
    mat: buildCastMaterial({ fe: 0.6, cu: 0.4 }, 'gear'),
    progress: 0.5,
    fromDir: 3,
    moved: false,
  }
  grid()[y24 + 2][4] = hxSave
  grid()[y24 + 2][5] = ikSave
  grid()[y24 + 2][6] = vlvSave
  grid()[y24 + 2][7] = bAlloy

  const saveCode = await encodeSaveString(game)
  assert.ok(
    saveCode.startsWith('PF') && saveCode.length < 3000,
    `Suite 24e: v1 save string is compact (${saveCode.length} chars)`,
  )
  const meta = await decodeAndApplySaveString(game, saveCode)
  assert.strictEqual(meta.version, 1, 'Suite 24e: Decoded save string reports version 1')
  assert.strictEqual(
    grid()[y24][6].item.mat.fullName,
    '二氧化硫齿轮',
    'Suite 24e: 二氧化硫齿轮 survives v1 compPalette save/load losslessly',
  )
  assert.strictEqual(
    grid()[y24 + 2][7].item.mat.fullName,
    '铁铜合金齿轮',
    'Suite 24e: 铁铜合金齿轮 survives v1 compPalette save/load losslessly',
  )
  assert.strictEqual(
    grid()[y24 + 2][7].item.mat.strength,
    buildCastMaterial({ fe: 0.6, cu: 0.4 }, 'gear').strength,
    'Suite 24e: Alloy strength & override bonus preserved',
  )
  assert.strictEqual(
    grid()[y24 + 2][4].fluidClosedMask,
    1 << 0,
    'Suite 24e: HX fluidClosedMask preserved in binary save string',
  )
  assert.strictEqual(
    grid()[y24 + 2][4].closedMask,
    1 << 2,
    'Suite 24e: HX closedMask preserved in binary save string',
  )
  assert.strictEqual(
    grid()[y24 + 2][5].targetRpm,
    3450,
    'Suite 24e: Intake targetRpm preserved in binary save string',
  )
  assert.ok(
    Math.abs(grid()[y24 + 2][6].flowRate - 0.37) < 0.015,
    'Suite 24e: Valve 37% flowRate preserved in binary save string',
  )
})
test('25. 隧道带与导热步长', async () => {
  // ===== Test Suite 25: Tunnel Conveyor Belt (insulated_belt) + 3 Automated-Test Bug Fixes =====
  // 25a. Tunnel conveyor belt isolates items from hot ambient air while exposed belt melts ice gear
  const y25 = findClearRow25(22)
  const bTunnel = createBuilding('insulated_belt', 1)
  bTunnel.item = {
    type: 'gear',
    temp: -8,
    mat: buildCastMaterial({ water: 1 }, 'gear'),
    meltProg: 0,
    progress: 0.5,
    fromDir: 3,
    moved: false,
  }
  const bExposed = createBuilding('belt', 1)
  bExposed.item = {
    type: 'gear',
    temp: -8,
    mat: buildCastMaterial({ water: 1 }, 'gear'),
    meltProg: 0,
    progress: 0.5,
    fromDir: 3,
    moved: false,
  }
  // Block exits with solar panels so items stay on their belts for 10s
  grid()[y25][4] = bTunnel
  grid()[y25][5] = createBuilding('solar', 0)
  grid()[y25 + 1][4] = bExposed
  grid()[y25 + 1][5] = createBuilding('solar', 0)
  for (let i = 0; i < 200; i++) {
    game.world.envTempGrid[y25][4] = 80
    game.world.envTempGrid[y25 + 1][4] = 80
    stepSimulation(game, 0.05)
  }
  assert.ok(bTunnel.item !== null, 'Suite 25a: Ice gear on insulated_belt does NOT melt even on an 80°C tile')
  assert.strictEqual(
    bTunnel.item.temp,
    -8,
    `Suite 25a: insulated_belt isolates item temperature completely (got ${bTunnel.item.temp}°C)`,
  )
  assert.strictEqual(bTunnel.item.meltProg || 0, 0, 'Suite 25a: insulated_belt item has zero meltProg')
  assert.strictEqual(bExposed.item, null, 'Suite 25a: Ice gear on exposed belt melts away on an 80°C tile')

  // 25b. Bug #1: Lead smelting delivers lead_ingot over exposed belts + meltProg persists in JSON & binary save
  const hOrig = game.world.hubOrigin
  // Clear a strip to the left of HUB: (hx-4, hy) smelter -> 3 exposed belts -> HUB (hx, hy)
  const lx = hOrig.x - 4,
    ly = hOrig.y
  assert.ok(lx >= 2, 'seed provides room for lead line')
  {
    for (let dx = 0; dx < 4; dx++) grid()[ly][lx + dx] = null
    const pbSm = createBuilding('smelter', 1)
    pbSm.chamberTemp = 720
    pbSm.targetTempC = 720
    pbSm.solidOutDir = 1
    pbSm.solidOutMask = 1 << 1
    pbSm.gasOutDir = 0
    pbSm.gasOutMask = 1 << 0
    pbSm.solids = [
      { type: 'galena_ore', temp: 25 },
      { type: 'galena_ore', temp: 25 },
      { type: 'galena_ore', temp: 25 },
      { type: 'galena_ore', temp: 25 },
    ]
    pbSm.gasesIn = { o2: 2000 }
    grid()[ly][lx] = pbSm
    grid()[ly][lx + 1] = createBuilding('belt', 1)
    grid()[ly][lx + 2] = createBuilding('belt', 1)
    grid()[ly][lx + 3] = createBuilding('belt', 1)
    // Power & vent for smelter
    grid()[ly - 1][lx] = createBuilding('vent', 0)
    grid()[ly + 1][lx] = createBuilding('terminal', 0)
    grid()[ly + 1][lx + 1] = createBuilding('solar', 0)
    grid()[ly + 1][lx + 2] = createBuilding('solar', 0)
    grid()[ly + 1][lx + 3] = createBuilding('solar', 0)
    recomputePowerGrid(game)
    const pbBefore = game.economy.deliveredCounts.lead_ingot || 0
    for (let i = 0; i < 160; i++) stepSimulation(game, 0.05) // 8 seconds
    const pbAfter = game.economy.deliveredCounts.lead_ingot || 0
    assert.ok(
      pbAfter - pbBefore >= 2,
      `Suite 25b: Lead smelting delivers lead_ingot over 3 exposed belts in 8s (delivered ${pbAfter - pbBefore})`,
    )
  }

  // Verify meltProg survives both JSON (saveGame/loadGame) and binary string (encode/decode) AND insulated_belt round-trips
  const bMeltTest = createBuilding('belt', 1)
  bMeltTest.item = {
    type: 'gear',
    temp: 20,
    mat: buildCastMaterial({ water: 1 }, 'gear'),
    meltProg: 0.63,
    progress: 0.5,
    fromDir: 3,
    moved: false,
  }
  grid()[y25][8] = bMeltTest
  saveGame(game)
  loadGame(game)
  assert.ok(
    Math.abs((grid()[y25][8].item.meltProg || 0) - 0.63) < 0.01,
    `Suite 25b: meltProg preserved across local JSON save/load (got ${grid()[y25][8].item.meltProg})`,
  )
  assert.strictEqual(
    grid()[y25][4].type,
    'insulated_belt',
    'Suite 25a: insulated_belt preserved across local JSON save/load',
  )
  const sc25 = await encodeSaveString(game)
  await decodeAndApplySaveString(game, sc25)
  assert.ok(
    Math.abs((grid()[y25][8].item.meltProg || 0) - 0.63) < 0.02,
    `Suite 25b: meltProg preserved across binary save string (got ${grid()[y25][8].item.meltProg})`,
  )
  assert.strictEqual(
    grid()[y25][4].type,
    'insulated_belt',
    'Suite 25a: insulated_belt preserved across binary save string',
  )
  assert.strictEqual(
    grid()[y25][4].item.temp,
    -8,
    'Suite 25a: insulated_belt item temp preserved across binary save string',
  )

  // 25c. Bug #2: Heat conduction between two 100L water tanks via heat_pipe is timestep-independent (50ms vs 16.67ms)
  function runConductionTest(dt, steps) {
    const r = findClearRow25(26)
    for (let x = 2; x <= 10; x++) {
      grid()[r][x] = null
      game.world.envTempGrid[r][x] = 25
    }
    const tHot = createBuilding('tank', 0)
    tHot.fluids = { water: 100 }
    tHot.temp = 85
    tHot.closedMask = 15 & ~(1 << 1)
    syncLegacyFluidFields(tHot)
    const hp = createBuilding('heat_pipe', 0)
    hp.temp = 25
    hp.closedMask = 15 & ~((1 << 1) | (1 << 3))
    const tCold = createBuilding('tank', 0)
    tCold.fluids = { water: 100 }
    tCold.temp = 25
    tCold.closedMask = 15 & ~(1 << 3)
    syncLegacyFluidFields(tCold)
    grid()[r][4] = tHot
    grid()[r][5] = hp
    grid()[r][6] = tCold
    for (let i = 0; i < steps; i++) stepSimulation(game, dt)
    const res = tCold.temp
    grid()[r][4] = null
    grid()[r][5] = null
    grid()[r][6] = null
    return res
  }
  const cold50ms = runConductionTest(0.05, 200) // 10.0s @ 50ms
  const cold16ms = runConductionTest(1 / 60, 600) // 10.0s @ 16.67ms
  assert.ok(
    cold50ms > 40 && cold16ms > 40,
    `Suite 25c: Cold tank heats significantly at both 50ms (${cold50ms.toFixed(2)}°C) and 16.67ms (${cold16ms.toFixed(2)}°C)`,
  )
  assert.ok(
    Math.abs(cold50ms - cold16ms) < 1.0,
    `Suite 25c: Timestep independence holds (50ms=${cold50ms.toFixed(2)}°C vs 16.67ms=${cold16ms.toFixed(2)}°C, diff=${Math.abs(cold50ms - cold16ms).toFixed(3)}°C)`,
  )

  // 25d. Bug #3: In-place replacement preserves solid mat (belt->storage) and multi-fluid map (pipe->valve)
  game.runtime.creativeMode = true
  const r3 = findClearRow25(28)
  grid()[r3][4] = null
  grid()[r3][6] = null
  const bIce25 = createBuilding('belt', 1)
  bIce25.item = {
    type: 'gear',
    temp: -5,
    mat: buildCastMaterial({ water: 1 }, 'gear'),
    meltProg: 0.12,
    progress: 0.5,
    fromDir: 3,
    moved: false,
  }
  grid()[r3][4] = bIce25
  assert.strictEqual(
    placeAt(game, 4, r3, 'storage', 1, true),
    true,
    'Suite 25d: Placing storage over belt succeeds',
  )
  const stAfter = grid()[r3][4]
  assert.strictEqual(stAfter.items.length, 1, 'Suite 25d: Storage retains carried item')
  assert.strictEqual(
    evalSolidEntity(stAfter.items[0]).fullName,
    '冰齿轮',
    'Suite 25d: Storage preserves ice gear mat (does NOT revert to iron)',
  )
  assert.strictEqual(
    evalSolidEntity(stAfter.items[0]).meltC,
    0,
    'Suite 25d: Preserved ice gear retains meltC=0°C',
  )

  const pMix = createBuilding('pipe', 1)
  pMix.fluids = { water: 4, ch3oh: 3 }
  pMix.temp = 30
  syncLegacyFluidFields(pMix)
  grid()[r3][6] = pMix
  assert.strictEqual(
    placeAt(game, 6, r3, 'valve', 1, true),
    true,
    'Suite 25d: Placing valve over pipe succeeds',
  )
  stepSimulation(game, 0.05)
  const vAfter = grid()[r3][6]
  assert.ok(
    Math.abs((vAfter.fluids.water || 0) - 4) < 0.05 && Math.abs((vAfter.fluids.ch3oh || 0) - 3) < 0.05,
    `Suite 25d: Valve retains full 4L water + 3L ch3oh after simulation step (got water=${vAfter.fluids.water}, ch3oh=${vAfter.fluids.ch3oh})`,
  )
  game.runtime.creativeMode = false
})
test('26. 打包与灌装', async () => {
  // ===== Test Suite 26: Packer (count/timer/unpack) & Bottler (fill/empty) + Lossless Save =====
  const y26 = findClearRow25(32)
  for (let x = 2; x <= 14; x++) {
    grid()[y26][x] = null
    grid()[y26 + 1][x] = null
    grid()[y26 + 2][x] = null
  }

  // 26a. Packer count mode (wait until exact count, then pack; unpack restores all items & mats)
  const pkCount = createBuilding('packer', 1)
  pkCount.mode = 'pack'
  pkCount.packPolicy = 'count'
  pkCount.packTargetCount = 5
  const bOutC = createBuilding('belt', 1)
  const bStopC = createBuilding('solar', 0)
  grid()[y26][4] = pkCount
  grid()[y26][5] = bOutC
  grid()[y26][6] = bStopC

  const alloyMat26 = buildCastMaterial({ fe: 0.6, cu: 0.4 }, 'gear')
  assert.strictEqual(tryInsertItem(game, 4, y26, 'iron_ingot', 1, 60), true)
  assert.strictEqual(tryInsertItem(game, 4, y26, 'copper_ingot', 1, 70), true)
  assert.strictEqual(tryInsertItem(game, 4, y26, 'gear', 1, 80, alloyMat26), true)
  assert.strictEqual(tryInsertItem(game, 4, y26, 'coal', 1, 25), true)
  for (let i = 0; i < 60; i++) stepSimulation(game, 0.05) // 3s with only 4/5 items
  assert.strictEqual(
    bOutC.item,
    null,
    'Suite 26a: Count-mode packer waits indefinitely when below target count (4/5)',
  )
  assert.strictEqual(pkCount.buf.length, 4, 'Suite 26a: 4 items remain buffered')
  // 5th item triggers package dispatch
  assert.strictEqual(tryInsertItem(game, 4, y26, 'lead_ingot', 1, 90), true)
  stepSimulation(game, 0.05)
  assert.ok(
    bOutC.item && bOutC.item.type === 'package',
    'Suite 26a: Count-mode packer emits package once 5/5 reached',
  )
  assert.strictEqual(bOutC.item.mat.items.length, 5, 'Suite 26a: Package contains all 5 items')
  assert.strictEqual(
    bOutC.item.mat.items[2].mat.fullName,
    '铁铜合金齿轮',
    'Suite 26a: Inner alloy gear mat preserved in package',
  )

  // Unpack mode on same packer building type
  const pkUnpack = createBuilding('packer', 1)
  pkUnpack.mode = 'unpack'
  const stUnpack = createBuilding('storage', 1)
  stUnpack.outPaused = true
  grid()[y26][8] = pkUnpack
  grid()[y26][9] = stUnpack
  assert.strictEqual(
    tryInsertItem(game, 8, y26, 'iron_ore', 1, 25),
    false,
    'Suite 26a: Unpack mode rejects non-package items',
  )
  assert.strictEqual(
    tryInsertItem(game, 8, y26, 'package', 1, bOutC.item.temp, bOutC.item.mat),
    true,
    'Suite 26a: Unpack mode accepts package',
  )
  for (let i = 0; i < 12; i++) stepSimulation(game, 0.05)
  assert.strictEqual(stUnpack.items.length, 5, 'Suite 26a: Unpacker outputs all 5 inner items')
  assert.strictEqual(
    stUnpack.items[2].mat.fullName,
    '铁铜合金齿轮',
    'Suite 26a: Unpacked alloy gear preserves exact mat',
  )

  // 26b. Packer timer mode: empty never emits, partial emits at 2s, full-16 blocks belt until 2s
  const pkTimer = createBuilding('packer', 1)
  pkTimer.mode = 'pack'
  pkTimer.packPolicy = 'timer'
  pkTimer.packIntervalSec = 2.0
  const bOutT = createBuilding('belt', 1)
  grid()[y26 + 1][4] = pkTimer
  grid()[y26 + 1][5] = bOutT
  grid()[y26 + 1][6] = createBuilding('solar', 0)
  // Empty -> 3s -> no package
  for (let i = 0; i < 60; i++) stepSimulation(game, 0.05)
  assert.strictEqual(bOutT.item, null, 'Suite 26b: Timer-mode packer does NOT emit when empty')
  // Partial (3 items) -> 1.5s still waiting -> 2.05s emits 3-item package
  for (let k = 0; k < 3; k++) assert.strictEqual(tryInsertItem(game, 4, y26 + 1, 'iron_ore', 1, 25), true)
  for (let i = 0; i < 30; i++) stepSimulation(game, 0.05) // 1.5s
  assert.strictEqual(bOutT.item, null, 'Suite 26b: Timer-mode packer does not emit before 2.0s')
  for (let i = 0; i < 12; i++) stepSimulation(game, 0.05) // +0.6s => 2.1s
  assert.ok(
    bOutT.item && bOutT.item.type === 'package' && bOutT.item.mat.items.length === 3,
    'Suite 26b: Timer-mode packer emits partial 3-item package at 2.0s',
  )
  bOutT.item = null
  // Full 16 items -> 17th blocked -> still blocked at 1.0s -> emits 16-item package at 2.05s
  for (let k = 0; k < 16; k++) assert.strictEqual(tryInsertItem(game, 4, y26 + 1, 'copper_ore', 1, 25), true)
  assert.strictEqual(
    tryInsertItem(game, 4, y26 + 1, 'copper_ore', 1, 25),
    false,
    'Suite 26b: Timer-mode packer blocks 17th item when full (16/16)',
  )
  for (let i = 0; i < 20; i++) stepSimulation(game, 0.05) // 1.0s
  assert.strictEqual(bOutT.item, null, 'Suite 26b: Full 16-item timer packer still waits until 2.0s')
  assert.strictEqual(
    tryInsertItem(game, 4, y26 + 1, 'copper_ore', 1, 25),
    false,
    'Suite 26b: Belt remains blocked while full & waiting for timer',
  )
  for (let i = 0; i < 22; i++) stepSimulation(game, 0.05) // +1.1s => 2.1s
  assert.ok(
    bOutT.item && bOutT.item.type === 'package' && bOutT.item.mat.items.length === 16,
    'Suite 26b: Full 16-item package emitted once 2.0s timer expires',
  )

  // 26c. Bottler fill mode (mixed liquid -> canister) & empty mode (canister -> pipe) + gas canister
  const pSrc = createBuilding('pipe', 1)
  pSrc.fluids = { water: 6, ch3oh: 4 }
  pSrc.temp = 42
  syncLegacyFluidFields(pSrc)
  const btFill = createBuilding('bottler', 1)
  btFill.mode = 'fill'
  const bCanOut = createBuilding('belt', 1)
  grid()[y26 + 2][3] = pSrc
  grid()[y26 + 2][4] = btFill
  grid()[y26 + 2][5] = bCanOut
  grid()[y26 + 2][6] = createBuilding('solar', 0)
  for (let i = 0; i < 30; i++) stepSimulation(game, 0.05) // 1.5s
  assert.ok(
    bCanOut.item && bCanOut.item.type === 'canister',
    'Suite 26c: Bottler fills and emits a fluid canister onto conveyor belt',
  )
  assert.ok(
    Math.abs((bCanOut.item.mat.fluids.water || 0) - 6) < 0.2 &&
      Math.abs((bCanOut.item.mat.fluids.ch3oh || 0) - 4) < 0.2,
    'Suite 26c: Canister preserves exact mixed fluid composition (6L water + 4L ch3oh)',
  )

  const btEmpty = createBuilding('bottler', 1)
  btEmpty.mode = 'empty'
  const pDst = createBuilding('pipe', 1)
  grid()[y26 + 2][8] = btEmpty
  grid()[y26 + 2][9] = pDst
  assert.strictEqual(
    tryInsertItem(game, 8, y26 + 2, 'canister', 1, bCanOut.item.temp, bCanOut.item.mat),
    true,
    'Suite 26c: Empty-mode bottler accepts fluid canister',
  )
  for (let i = 0; i < 30; i++) stepSimulation(game, 0.05)
  assert.ok(
    Math.abs((pDst.fluids.water || 0) - 6) < 0.25 && Math.abs((pDst.fluids.ch3oh || 0) - 4) < 0.25,
    `Suite 26c: Emptied canister fluids flow into destination pipe (water=${pDst.fluids.water}, ch3oh=${pDst.fluids.ch3oh})`,
  )

  // 26d. Save/load round-trip (JSON & binary string) for packer, bottler, package containing canister + alloy gear
  const bNested = createBuilding('belt', 1)
  bNested.item = {
    type: 'package',
    temp: 45,
    mat: {
      kind: 'package',
      items: [
        { type: 'gear', temp: 80, mat: alloyMat26 },
        {
          type: 'canister',
          temp: 42,
          mat: { kind: 'canister', fluidKind: 'liquid', fluids: { water: 6, ch3oh: 4 }, temp: 42 },
        },
      ],
    },
    meltProg: 0,
    progress: 0.5,
    fromDir: 3,
    moved: false,
  }
  grid()[y26 + 1][8] = bNested
  grid()[y26 + 1][9] = createBuilding('solar', 0)

  saveGame(game)
  loadGame(game)
  assert.strictEqual(grid()[y26 + 1][4].type, 'packer', 'Suite 26d: Packer survives JSON save/load')
  assert.strictEqual(
    grid()[y26 + 1][4].packPolicy,
    'timer',
    'Suite 26d: Packer timer policy survives JSON save/load',
  )
  assert.strictEqual(grid()[y26 + 2][8].type, 'bottler', 'Suite 26d: Bottler survives JSON save/load')
  assert.strictEqual(
    grid()[y26 + 2][8].mode,
    'empty',
    'Suite 26d: Bottler empty mode survives JSON save/load',
  )
  assert.strictEqual(
    grid()[y26 + 1][8].item.mat.items[1].mat.fluids.ch3oh,
    4,
    'Suite 26d: Canister inside package survives JSON save/load',
  )

  const sc26 = await encodeSaveString(game)
  await decodeAndApplySaveString(game, sc26)
  assert.strictEqual(grid()[y26 + 1][4].type, 'packer', 'Suite 26d: Packer survives binary save string')
  assert.strictEqual(
    grid()[y26 + 1][4].packPolicy,
    'timer',
    'Suite 26d: Packer timer policy survives binary save string',
  )
  assert.strictEqual(
    grid()[y26 + 1][4].packIntervalSec,
    2.0,
    'Suite 26d: Packer interval survives binary save string',
  )
  assert.strictEqual(grid()[y26 + 2][8].type, 'bottler', 'Suite 26d: Bottler survives binary save string')
  assert.strictEqual(
    grid()[y26 + 2][8].mode,
    'empty',
    'Suite 26d: Bottler empty mode survives binary save string',
  )
  const restoredPkg = grid()[y26 + 1][8].item
  assert.strictEqual(restoredPkg.type, 'package', 'Suite 26d: Package item survives binary save string')
  assert.strictEqual(
    restoredPkg.mat.items[0].mat.fullName,
    '铁铜合金齿轮',
    'Suite 26d: Alloy gear inside package survives binary save string',
  )
  assert.ok(
    Math.abs((restoredPkg.mat.items[1].mat.fluids.water || 0) - 6) < 0.05 &&
      Math.abs((restoredPkg.mat.items[1].mat.fluids.ch3oh || 0) - 4) < 0.05,
    'Suite 26d: Mixed-fluid canister inside package survives binary save string losslessly',
  )

  // 26e. Live inspector status refresh for packer (#inspActualPackerCount & #inspActualPackerTimer)
  const pkUi = createBuilding('packer', 1)
  pkUi.mode = 'pack'
  pkUi.packPolicy = 'count'
  pkUi.packTargetCount = 12
  grid()[y26][3] = pkUi
  selectCell(3, y26)
  updateInspector()
  assert.ok(
    document.getElementById('inspActualPackerCount'),
    'Suite 26e: #inspActualPackerCount rendered in inspector',
  )
  assert.strictEqual(
    document.getElementById('inspActualPackerCount').textContent,
    '已装 0/12 个',
    'Suite 26e: Initial count readout is 0/12',
  )
  pkUi.buf.push(
    { type: 'iron_ore', temp: 25 },
    { type: 'iron_ore', temp: 25 },
    { type: 'iron_ore', temp: 25 },
  )
  updateInspectorStatusOnly()
  assert.strictEqual(
    document.getElementById('inspActualPackerCount').textContent,
    '已装 3/12 个',
    'Suite 26e: #inspActualPackerCount updates live via updateInspectorStatusOnly',
  )
  pkUi.packPolicy = 'timer'
  pkUi.packIntervalSec = 10
  pkUi.packTimer = 3.5
  updateInspector()
  pkUi.packTimer = 6.0
  updateInspectorStatusOnly()
  assert.ok(
    document.getElementById('inspActualPackerTimer').textContent.includes('已装 3/16') &&
      document.getElementById('inspActualPackerTimer').textContent.includes('剩 4.0s'),
    `Suite 26e: #inspActualPackerTimer updates live (got: ${document.getElementById('inspActualPackerTimer').textContent})`,
  )
})
