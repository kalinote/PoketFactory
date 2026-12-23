import { clearArea, placed, selectCell } from './setup'

import { game } from '@/app/session'
import { createLegacyBuilding as createBuilding } from '@/buildings/factory'
import { getBuildingPowerDemand } from '@/buildings/kinds'
import { setPortFilterList } from '@/buildings/ports'
import { getSmartRecommendedKeys } from '@/buildings/recommendations'
import type { Amounts } from '@/core/types/material'
import { loadGame, saveGame } from '@/persistence/local'
import { getEnvTemp, getEnvWindSpeed } from '@/simulation/environment/temperature'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { stepSimulation } from '@/simulation/step'
import { captureBuildingSnapshot } from '@/simulation/telemetry'
import { updateInspector } from '@/ui/inspector/inspector'
import { getStatsMetricsForBuilding } from '@/ui/inspector/metrics'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { setBuildingAt } from '@/world/grid'
import assert from 'node:assert'
import { test } from 'vitest'
import { getNode } from '../dom'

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
  setBuildingAt(game, 24, 35, pIn20)
  setBuildingAt(game, 25, 35, hxLiq)
  setBuildingAt(game, 26, 35, pOut20)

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
  setBuildingAt(game, 24, 36, caA)
  setBuildingAt(game, 25, 36, hpA)
  setBuildingAt(game, 26, 36, hxA)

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
  setBuildingAt(game, 24, 42, caB)
  setBuildingAt(game, 25, 42, hpB)
  setBuildingAt(game, 26, 42, hxB)
  setBuildingAt(game, 27, 42, ikB)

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
  setBuildingAt(game, 24, 35, asm21)
  selectCell(24, 35)
  updateInspector()
  updateInspectorStatusOnly()
  assert.ok(getNode('inspStatus').textContent.length > 0, 'v51 #6: Assembler inspector shows a status')

  // 21b. Intake RPM precision + efficiency scaling + stats metrics (flow & rpm)
  const ik21 = createBuilding('intake', 1)
  ik21.blowMode = 'env'
  ik21.targetRpm = 3000
  ik21.powered = true
  ik21.powerRatio = 0.5
  setBuildingAt(game, 24, 37, ik21)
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
  setBuildingAt(game, 24, 39, sm21)
  stepSimulation(game, 0.2)
  assert.ok(
    sm21.effectiveTargetTempC != null && sm21.effectiveTargetTempC < 700 && sm21.effectiveTargetTempC > 550,
    `v51 #4: Smelter effectiveTargetTempC scaled by 60% power (got ${sm21.effectiveTargetTempC}°C)`,
  )
  assert.ok(
    sm21.effectiveBackPressBar != null &&
      sm21.effectiveBackPressBar >= 5.5 &&
      sm21.effectiveBackPressBar <= 6.5,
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
  setBuildingAt(game, 23, 42, pInGs)
  setBuildingAt(game, 24, 42, gs21)
  setBuildingAt(game, 25, 42, pOutPure)
  setBuildingAt(game, 24, 43, pOutRest)
  for (let i = 0; i < 10; i++) stepSimulation(game, 0.2)
  assert.ok(
    (pOutPure.fluids.co || 0) > 20 &&
      !((pOutPure.fluids.co2 ?? 0) > 0.1) &&
      !((pOutPure.fluids.o2 ?? 0) > 0.1),
    'v51 #5: Gas separator port filter outputs ONLY CO on Right port',
  )
  assert.ok(
    (pOutRest.fluids.co2 || 0) > 10 && (pOutRest.fluids.o2 || 0) > 10 && !((pOutRest.fluids.co ?? 0) > 0.1),
    'v51 #5: Unfiltered port outputs residual gases (CO2 + O2) without CO',
  )

  // 21e. Equation-driven port filter recommendation
  const chEq = createBuilding('smelter', 1)
  chEq.solids = [
    { type: 'iron_ore', temp: 25 },
    { type: 'coal', temp: 25 },
  ]
  setBuildingAt(game, 28, 41, chEq)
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
  const sumFluids = (m: Amounts) => Object.values(m || {}).reduce((a, v) => a + (v > 0 ? v : 0), 0)

  // 22a. Regulator -> Valve -> Heat Exchanger -> Pipe -> Vent (with North Caster in heat-only mode)
  // Layout: (26,41) hp_tank -> (26,40) regulator(dir=0) -> (26,39) valve(dir=0) -> (26,38) heat_exchanger -> (27,38) pipe -> (28,38) vent
  //         and (26,37) caster directly North of heat_exchanger, isolated from fluid via fluidClosedMask = (1 << 0)
  const hp22 = createBuilding('hp_tank', 0)
  hp22.fluids = { o2: 15000 }
  hp22.temp = 25
  syncLegacyFluidFields(hp22)
  const reg22 = createBuilding('regulator', 0) // North
  reg22.powered = true
  reg22.powerRatio = 1
  const vlv22 = createBuilding('valve', 0) // North
  vlv22.open = true
  vlv22.flowRate = 1
  const hx22 = createBuilding('heat_exchanger', 0)
  hx22.temp = 25
  hx22.fluidClosedMask = 1 << 0 // North side: heat-only (disconnect fluid from caster)
  const p22 = createBuilding('pipe', 0)
  const vnt22 = createBuilding('vent', 1)
  const ca22 = createBuilding('caster', 1)
  ca22.temp = 25

  setBuildingAt(game, 26, 41, hp22)
  setBuildingAt(game, 26, 40, reg22)
  setBuildingAt(game, 26, 39, vlv22)
  setBuildingAt(game, 26, 38, hx22)
  setBuildingAt(game, 27, 38, p22)
  setBuildingAt(game, 28, 38, vnt22)
  setBuildingAt(game, 26, 37, ca22)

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
  hxLiq22.temp = 95
  syncLegacyFluidFields(hxLiq22)
  hxLiq22.fluidClosedMask = 1 << 0 // North port: heat-only
  const caLiq22 = createBuilding('caster', 1)
  caLiq22.temp = 25
  setBuildingAt(game, 33, 38, hxLiq22)
  setBuildingAt(game, 33, 37, caLiq22)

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
  assert.ok(saveGame(game))
  assert.ok(loadGame(game))
  const hxReloaded = placed('heat_exchanger', 33, 38)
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

  setBuildingAt(game, 24, 35, pColdIn)
  setBuildingAt(game, 25, 35, pColdOut)
  setBuildingAt(game, 24, 37, pWarmIn)
  setBuildingAt(game, 25, 37, pWarmOut)
  setBuildingAt(game, 24, 39, pAcidIn)
  setBuildingAt(game, 25, 39, pAcidOut)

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
