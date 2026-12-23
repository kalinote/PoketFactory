import { placed, selectCell } from './setup'

import { game } from '@/app/session'
import { getChamberGasOutMask, getChamberSolidOutMask } from '@/buildings/chambers'
import { createLegacyBuilding as createBuilding } from '@/buildings/factory'
import { getPortFilterList, setChamberPortRole, setPortFilterList } from '@/buildings/ports'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { stepSimulation } from '@/simulation/step'
import { syncInspectorTabUI } from '@/ui/inspector/tabState'
import { renderPortsTabView } from '@/ui/ports/diagram'
import { getBuildingAt, getObstacle, isHub, setBuildingAt } from '@/world/grid'
import assert from 'node:assert'
import { test } from 'vitest'
import { getNode } from '../dom'

function setupPorts() {
  // 2. v40 single-tile multi-port smelter (2 solid-out + 2 gas-out, zero leakage)
  const sm = createBuilding('smelter', 0)
  setBuildingAt(game, 10, 10, sm)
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
  setBuildingAt(game, 10, 9, stN)
  const stE = createBuilding('storage', 1)
  stE.outPaused = true
  setBuildingAt(game, 11, 10, stE)
  const pipeS = createBuilding('pipe', 2)
  setBuildingAt(game, 10, 11, pipeS)
  const pipeW = createBuilding('pipe', 3)
  setBuildingAt(game, 9, 10, pipeW)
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
  setBuildingAt(game, 10, 15, stSrc)
  const stDstE = createBuilding('storage', 1)
  stDstE.outPaused = true
  setBuildingAt(game, 11, 15, stDstE)
  const stDstS = createBuilding('storage', 2)
  stDstS.outPaused = true
  setBuildingAt(game, 10, 16, stDstS)

  // 4. v40 tank fluid whitelist to pipes
  const tk = createBuilding('tank', 0)
  tk.fluids = { h2so4: 10, water: 10 }
  tk.volL = 20
  setPortFilterList(tk, 1, ['h2so4'])
  setBuildingAt(game, 15, 15, tk)
  const tkPipeE = createBuilding('pipe', 1)
  setBuildingAt(game, 16, 15, tkPipeE)
  const tkPipeS = createBuilding('pipe', 2)
  setBuildingAt(game, 15, 16, tkPipeS)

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
  setBuildingAt(game, 18, 18, cell)

  for (let i = 0; i < 15; i++) stepSimulation(game, 0.2)

  return { sm, stN, stE, pipeS, pipeW, stDstE, stDstS, tkPipeE, tkPipeS, cell }
}
test('2. 单格热腔四向过滤', () => {
  const { sm, stN, stE, pipeS, pipeW } = setupPorts()
  assert.deepStrictEqual(
    stN.items.map((i) => i.type),
    ['copper_ingot'],
    'Smelter N -> copper_ingot only',
  )
  assert.deepStrictEqual(
    stE.items.map((i) => i.type),
    ['feo'],
    'Smelter E -> feo only',
  )
  assert.deepStrictEqual(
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
  assert.deepStrictEqual(
    stDstE.items.map((i) => i.type).sort(),
    ['copper_ingot', 'iron_ingot'],
    'Storage E -> ingots only',
  )
  assert.deepStrictEqual(
    stDstS.items.map((i) => i.type),
    ['coal'],
    'Storage S -> unclaimed coal only',
  )
})

test('4. 储罐流体过滤', () => {
  const { tkPipeE, tkPipeS } = setupPorts()
  assert.ok(
    (tkPipeE.fluids.h2so4 || 0) > 0.1 && !((tkPipeE.fluids.water ?? 0) > 0.01),
    'Tank E -> h2so4 only',
  )
  assert.ok(
    (tkPipeS.fluids.water || 0) > 0.1 && !((tkPipeS.fluids.h2so4 ?? 0) > 0.01),
    'Tank S -> unclaimed water only',
  )
})

test('5. 铅酸电池进度', async () => {
  setupPorts()
  const code = await encodeSaveString(game)
  await decodeAndApplySaveString(game, code)
  assert.ok(
    Math.abs((placed('cell', 18, 18).pbRxnProg || 0) - 0.44) < 0.01,
    'v39: Binary cell pbRxnProg preserved',
  )
})

test('6. 端口面板', () => {
  const { sm } = setupPorts()
  // 6. UI rendering check
  selectCell(10, 10)
  syncInspectorTabUI(true, true, true)
  assert.strictEqual(getNode('inspTabPorts').textContent, '接口 · 4滤', 'Ports tab badge')
  renderPortsTabView(10, 10, sm, true)
  assert.ok(getNode('portConfigDrawer').classList.contains('show'), 'portConfigDrawer visible')
})

test('7. 直连电池与枢纽', () => {
  // 7. v41 Fix P1-A: Tank whitelist enforced for direct Electrochem Cell & direct Hub delivery
  const tkCell = createBuilding('tank', 0)
  tkCell.fluids = { h2: 1500, o2: 1500 }
  tkCell.volL = 3000
  tkCell.closedMask = (1 << 0) | (1 << 2) | (1 << 3) // only E(1) open
  tkCell.topPortMask = 1 << 1
  setPortFilterList(tkCell, 1, ['o2'])
  setBuildingAt(game, 7, 7, tkCell)
  const directCell = createBuilding('cell', 1)
  setBuildingAt(game, 8, 7, directCell)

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
  setBuildingAt(game, hubLeftX, hubY, tkHub)
  const delivBeforeH2 = game.economy.deliveredFluids.h2 || 0
  const delivBeforeO2 = game.economy.deliveredFluids.o2 || 0

  for (let i = 0; i < 5; i++) stepSimulation(game, 0.2)

  assert.ok(
    (directCell.gasIn.o2 || 0) > 200 && !((directCell.gasIn.h2 ?? 0) > 0.1),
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
      if (!getBuildingAt(game, x, y) && !isHub(game, x, y) && !getObstacle(game, x, y)) {
        acidX = x
        acidY = y
        break
      }
  setBuildingAt(game, acidX, acidY, tkAcid)
  // Run ~20% of sulfuric_acid_synthesis (duration ~4s -> step 0.8s)
  for (let i = 0; i < 4; i++) stepSimulation(game, 0.2)
  assert.strictEqual(tkAcid.activeRuleId, 'sulfuric_acid_synthesis', 'P2: Sulfuric acid reaction active')
  const progMid = tkAcid.progress
  assert.ok(progMid > 0.05 && progMid < 0.9, 'P2: Reaction in progress before export')

  // Export binary v41 save mid-reaction, wipe, and re-import
  const code = await encodeSaveString(game)
  setBuildingAt(game, 10, 10, null)
  setBuildingAt(game, 10, 15, null)
  setBuildingAt(game, 15, 15, null)
  setBuildingAt(game, 18, 18, null)
  setBuildingAt(game, acidX, acidY, null)
  const info = await decodeAndApplySaveString(game, code)
  assert.ok(info, 'Binary v41 decode ok')
  assert.strictEqual(getChamberSolidOutMask(placed('smelter', 10, 10)), 3, 'Binary smelter solidOutMask')
  assert.strictEqual(getChamberGasOutMask(placed('smelter', 10, 10)), 12, 'Binary smelter gasOutMask')
  assert.deepStrictEqual(
    getPortFilterList(placed('smelter', 10, 10), 3),
    ['steam', 'co2'],
    'Binary smelter W filter',
  )
  assert.ok(
    Math.abs((placed('smelter', 10, 10).ch3ohInL || 0) - 1.75) < 0.05,
    'v39: Binary ch3ohInL preserved',
  )
  assert.ok(
    Math.abs((placed('cell', 18, 18).pbRxnProg || 0) - 0.44) < 0.01,
    'v39: Binary cell pbRxnProg preserved',
  )
  assert.deepStrictEqual(
    getPortFilterList(placed('storage', 10, 15), 1),
    ['iron_ingot', 'copper_ingot'],
    'Binary storage E filter',
  )
  assert.deepStrictEqual(getPortFilterList(placed('tank', 15, 15), 1), ['h2so4'], 'Binary tank E filter')

  const tkAcid2 = placed('tank', acidX, acidY)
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
