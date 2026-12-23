import { clearArea, selectCell } from './setup'

import { game } from '@/app/session'
import { createLegacyBuilding as createBuilding } from '@/buildings/factory'
import { setPortFilterList } from '@/buildings/ports'
import { getBeltInputs } from '@/buildings/routing'
import { requiredAt } from '@/core/collections'
import { buildCastMaterial } from '@/simulation/chemistry/materials'
import { getEnvTemp } from '@/simulation/environment/temperature'
import { stepSimulation } from '@/simulation/step'
import { canvasContext, element } from '@/ui/dom'
import { drawMachineObservation } from '@/ui/inspector/observation/machines'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { setBuildingAt } from '@/world/grid'
import assert from 'node:assert'
import { test } from 'vitest'
import { getNode } from '../dom'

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
  setBuildingAt(game, 25, 39, sm17)
  setBuildingAt(game, 25, 38, st17)
  setBuildingAt(game, 24, 39, hpOut17)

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
  setBuildingAt(game, 25, 39, smLegacy)
  setBuildingAt(game, 25, 38, stLeg)
  setBuildingAt(game, 24, 39, hpLeg)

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
  setBuildingAt(game, 24, 35, sm18)
  selectCell(24, 35)
  updateInspectorStatusOnly()
  const hdrTxt18 = getNode('inspStatus').textContent || ''
  assert.ok(
    hdrTxt18.includes('25.0L') && !hdrTxt18.includes('空腔'),
    `v48: Header shows molten iron instead of 空腔 (got: ${hdrTxt18})`,
  )

  const mockCtx18 = canvasContext(element('tankObserveCanvas', 'canvas'))
  const mockFooter18 = element('tankObserveFooter')
  const drawnTexts18 = getNode('tankObserveCanvas').drawnTexts
  drawMachineObservation(mockCtx18, 360, 220, mockFooter18, sm18, 24, 35, 1.0)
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
  setBuildingAt(game, 24, 36, caConn)
  setBuildingAt(game, 25, 36, beltDir)
  assert.ok(
    getBeltInputs(game, 25, 36).includes(3),
    'v49 #1: Direct belt east of E-facing caster connects from W(3)',
  )
  setBuildingAt(game, 25, 36, brConn)
  setBuildingAt(game, 26, 36, beltFar)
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
  setBuildingAt(game, 24, 36, caIron)
  setBuildingAt(game, 25, 36, stIron)

  for (let i = 0; i < 30; i++) stepSimulation(game, 0.2) // 6s
  assert.ok(
    caIron.temp > 200,
    `v49 #2: Molten iron heats caster body instead of vanishing (body=${caIron.temp.toFixed(1)}°C)`,
  )
  assert.strictEqual(stIron.items.length, 1, 'v49 #2: Molten iron solidifies below 1538°C and outputs gear')
  assert.ok(
    requiredAt(stIron.items, 0).temp > 300,
    `v49 #2: Demolded iron gear retains real physical temp instead of hardcoded 120°C (got ${requiredAt(stIron.items, 0).temp.toFixed(1)}°C)`,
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
  setBuildingAt(game, 24, 39, caWater)
  setBuildingAt(game, 25, 39, stWater)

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
    requiredAt(stWater.items, 0).temp <= 0.5,
    `v49 #3: Frozen ice gear demolds at <= 0°C (got ${requiredAt(stWater.items, 0).temp.toFixed(1)}°C)`,
  )
})

// Use the same initial air temperature on each run. An iron casting now
// releases latent heat next to the belt position used in this experiment.
test('19d. 传送带上的热锭给空气加热，冰齿轮吸热熔化', () => {
  clearArea(22, 34, 14, 10)
  const bHot = createBuilding('belt', 1)
  bHot.item = { type: 'iron_ingot', temp: 900, progress: 0, fromDir: 3, moved: false }
  const bBlock = createBuilding('storage', 1)
  bBlock.outPaused = true
  bBlock.closedMask = 15 // hold item on belt
  setBuildingAt(game, 24, 36, bHot)
  setBuildingAt(game, 25, 36, bBlock)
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
  setBuildingAt(game, 24, 38, bIce)
  setBuildingAt(game, 25, 38, bBlock)
  for (let i = 0; i < 60; i++) stepSimulation(game, 0.2) // 12s in ~25°C air -> warms > 0°C and melts
  assert.strictEqual(bIce.item, null, 'v49 #4: Exposed ice gear (meltC=0°C) melts away on warm belt')
})
