import { clearArea, placed, selectCell } from './setup'

import { game } from '@/app/session'
import { isHeatPortLockedDir } from '@/buildings/connections'
import { createBuilding } from '@/buildings/factory'
import { canHeatConductTarget, isFluidContainer, isPipeType } from '@/buildings/kinds'
import { requiredAt } from '@/core/collections'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { loadGame, saveGame } from '@/persistence/local'
import { getEnvTemp } from '@/simulation/environment/temperature'
import { stepSimulation } from '@/simulation/step'
import { renderPortsTabView } from '@/ui/ports/diagram'
import { getBuildingAt, getObstacle, getOre, isHub, setBuildingAt } from '@/world/grid'
import { evaluatePlacement, placeAt } from '@/world/placement'
import assert from 'node:assert'
import { test } from 'vitest'
import { getNode } from '../dom'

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
  setBuildingAt(game, 3, 25, stSolidSrc)
  setBuildingAt(game, 4, 25, hpNoMat)
  setBuildingAt(game, 5, 25, tkFluidSrc)
  for (let i = 0; i < 6; i++) stepSimulation(game, 0.2)
  assert.strictEqual('fluids' in hpNoMat, false, 'v43: heat_pipe never holds fluids')
  assert.strictEqual('item' in hpNoMat, false, 'v43: heat_pipe never holds solid items')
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
  setBuildingAt(game, 3, 28, smShort)
  setBuildingAt(game, 4, 28, hpShort)
  setBuildingAt(game, 5, 28, tkShort)

  // Long path (row 31): smelter(x=3) -> 6x hp(x=4..9) -> tank(x=10)
  const smLong = createBuilding('smelter', 0)
  smLong.chamberTemp = 800
  smLong.targetTempC = 800
  const hpChain = []
  setBuildingAt(game, 3, 31, smLong)
  for (let k = 0; k < 6; k++) {
    const hp = createBuilding('heat_pipe', 0)
    hpChain.push(hp)
    setBuildingAt(game, 4 + k, 31, hp)
  }
  const tkLong = createBuilding('tank', 0)
  tkLong.fluids = { water: 10 }
  tkLong.volL = 10
  tkLong.temp = 25
  setBuildingAt(game, 10, 31, tkLong)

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
    requiredAt(hpChain, 0).temp > requiredAt(hpChain, 2).temp &&
      requiredAt(hpChain, 2).temp > requiredAt(hpChain, 5).temp,
    `v43: Monotonic hot->cold gradient along heat_pipe chain (${requiredAt(hpChain, 0).temp.toFixed(0)} > ${requiredAt(hpChain, 2).temp.toFixed(0)} > ${requiredAt(hpChain, 5).temp.toFixed(0)})`,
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
  setBuildingAt(game, 4, 34, hxHot)
  setBuildingAt(game, 10, 34, hxCold)

  // Render ports tab for heat_exchanger and verify all 4 ports show 导热
  selectCell(4, 34)
  renderPortsTabView(4, 34, hxHot, true)
  const hxCross = getNode('portsCrossGrid')
  const hxAirNodes = hxCross.children.filter(
    (c) => (c.innerHTML || '').includes('🌬️空气换热') || (c.innerHTML || '').includes('🔥导热'),
  )
  assert.strictEqual(
    hxAirNodes.length,
    4,
    'v43/v46: Standalone heat exchanger shows all 4 thermal/air-exchange ports',
  )

  // Render ports tab for smelter connected to heat_pipe on E(1)
  getNode('portsCrossGrid').children.length = 0
  selectCell(3, 28)
  renderPortsTabView(3, 28, smShort, true)
  const smCross = getNode('portsCrossGrid')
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
  assert.ok(saveGame(game))
  setBuildingAt(game, 4, 28, null)
  setBuildingAt(game, 4, 34, null)
  assert.ok(loadGame(game))
  assert.strictEqual(placed('heat_pipe', 4, 28).type, 'heat_pipe', 'v43: JSON load restores heat_pipe')
  assert.strictEqual(placed('heat_pipe', 4, 28).closedMask, 5, 'v43: JSON load restores heat_pipe closedMask')
  assert.ok(
    Math.abs(placed('heat_pipe', 4, 28).temp - hpTempBefore) < 2,
    'v43: JSON load restores heat_pipe temp',
  )
  assert.ok(
    Math.abs(placed('heat_exchanger', 4, 34).temp - hxTempBefore) < 2,
    'v43: JSON load restores heat_exchanger temp',
  )

  const codeV43 = await encodeSaveString(game)
  setBuildingAt(game, 4, 28, null)
  setBuildingAt(game, 4, 34, null)
  const infoV43 = await decodeAndApplySaveString(game, codeV43)
  assert.ok(infoV43, 'v43: Binary v43 decode ok')
  assert.strictEqual(placed('heat_pipe', 4, 28).type, 'heat_pipe', 'v43: Binary load restores heat_pipe')
  assert.strictEqual(
    placed('heat_pipe', 4, 28).closedMask,
    5,
    'v43: Binary load restores heat_pipe closedMask',
  )
  assert.ok(
    Math.abs(placed('heat_pipe', 4, 28).temp - hpTempBefore) < 2,
    'v43: Binary load restores heat_pipe temp',
  )
  assert.ok(
    Math.abs(placed('heat_exchanger', 4, 34).temp - hxTempBefore) < 2,
    'v43: Binary load restores heat_exchanger temp',
  )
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
  setBuildingAt(game, 24, 25, elTest)
  setBuildingAt(game, 25, 25, hpAdj)
  setBuildingAt(game, 26, 25, gsTest)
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
  getNode('portsCrossGrid').children.length = 0
  selectCell(24, 25)
  renderPortsTabView(24, 25, elTest, true)
  assert.strictEqual(
    getNode('portsCrossGrid').children.filter((c) => (c.innerHTML || '').includes('🔥导热')).length,
    0,
    'v44 #1: Electrolyzer UI shows 0 thermal-locked ports',
  )
  getNode('portsCrossGrid').children.length = 0
  selectCell(26, 25)
  renderPortsTabView(26, 25, gsTest, true)
  assert.strictEqual(
    getNode('portsCrossGrid').children.filter((c) => (c.innerHTML || '').includes('🔥导热')).length,
    0,
    'v44 #1: Gas separator UI shows 0 thermal-locked ports',
  )

  // 14b. Fix #2: Cross-bridge heat_pipe disconnect shows '邻侧断开' on opposite side and restores from either side
  const hpL = createBuilding('heat_pipe', 0)
  const brM = createBuilding('bridge', 0)
  const hpR = createBuilding('heat_pipe', 0)
  setBuildingAt(game, 24, 28, hpL)
  setBuildingAt(game, 25, 28, brM)
  setBuildingAt(game, 26, 28, hpR)
  hpL.closedMask = 1 << 1 // Close E(1) port on left heat_pipe facing bridge
  getNode('portsCrossGrid').children.length = 0
  selectCell(26, 28)
  renderPortsTabView(26, 28, hpR, true)
  const rNodes = getNode('portsCrossGrid').children
  const westBtn = rNodes.find((c) => (c.className || '').includes('dir-3'))
  assert.ok(
    westBtn && (westBtn.innerHTML || '').includes('邻侧断开'),
    'v44 #2: Right heat_pipe across bridge displays 邻侧断开 when left side is closed',
  )
  westBtn.click()
  assert.strictEqual(
    hpL.closedMask & (1 << 1),
    0,
    'v44 #2: Clicking right side restores left closedMask across bridge',
  )
  assert.strictEqual(
    (hpR.closedMask ?? 0) & (1 << 3),
    0,
    'v44 #2: Clicking right side does NOT close right side',
  )

  // 14c. Fix #3: Bridge can replace heat_pipe on intersection, isolating perpendicular heat pipe networks
  const hpH1 = createBuilding('heat_pipe', 0)
  const hpCross = createBuilding('heat_pipe', 0)
  const hpH2 = createBuilding('heat_pipe', 0)
  const hpV1 = createBuilding('heat_pipe', 0)
  const hpV2 = createBuilding('heat_pipe', 0)
  setBuildingAt(game, 24, 32, hpH1)
  setBuildingAt(game, 25, 32, hpCross)
  setBuildingAt(game, 26, 32, hpH2)
  setBuildingAt(game, 25, 31, hpV1)
  setBuildingAt(game, 25, 33, hpV2)
  const replacedOk = placeAt(game, 25, 32, 'bridge', 0, true)
  assert.strictEqual(replacedOk, true, 'v44 #3: placeAt allows bridge to replace heat_pipe at intersection')
  assert.strictEqual(placed('bridge', 25, 32).type, 'bridge', 'v44 #3: Intersection tile is now a bridge')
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
      if (
        getOre(game, x, y) &&
        !getBuildingAt(game, x, y) &&
        !isHub(game, x, y) &&
        !getObstacle(game, x, y)
      ) {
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
  assert.strictEqual(placed('bridge', oreX, oreY).type, 'bridge', 'v45: Tile is now bridge')
})

test('16. 覆盖管道排液', () => {
  // 16. v46 Heat Pipe UI Compat Distinction + Plan A Bridge Fluid Evacuation & Preview Warning
  clearArea(22, 36, 12, 8)

  // 16a. Heat pipe port bar separates switch-open from actual thermal connection (🔥导热 / 不导热 / 待接)
  const elNb = createBuilding('electrolyzer', 0)
  const hpMid = createBuilding('heat_pipe', 0)
  const tkNb = createBuilding('tank', 0)
  setBuildingAt(game, 24, 38, elNb) // W(3) incompatible
  setBuildingAt(game, 25, 38, hpMid) // center
  setBuildingAt(game, 26, 38, tkNb) // E(1) compatible
  // N(0) & S(2) empty -> 待接
  getNode('portsCrossGrid').children.length = 0
  selectCell(25, 38)
  renderPortsTabView(25, 38, hpMid, true)
  const hpNodes = getNode('portsCrossGrid').children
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
  setBuildingAt(game, 24, 41, pLeft)
  setBuildingAt(game, 25, 41, pMid)
  setBuildingAt(game, 26, 41, pRight)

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
