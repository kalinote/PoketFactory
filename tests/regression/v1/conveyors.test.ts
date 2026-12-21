import { findClearRow, placed } from './setup'

import { game } from '@/app/session'
import { createBuilding } from '@/buildings/factory'
import { requiredAt } from '@/core/collections'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { loadGame, saveGame } from '@/persistence/local'
import { buildCastMaterial, evalSolidEntity } from '@/simulation/chemistry/materials'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { stepSimulation } from '@/simulation/step'
import { setBuildingAt } from '@/world/grid'
import { placeAt } from '@/world/placement'
import assert from 'node:assert'
import { test } from 'vitest'

test('25. 隧道带与导热步长', async () => {
  // ===== Test Suite 25: Tunnel Conveyor Belt (insulated_belt) + 3 Automated-Test Bug Fixes =====
  // 25a. Tunnel conveyor belt isolates items from hot ambient air while exposed belt melts ice gear
  const y25 = findClearRow(22)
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
  setBuildingAt(game, 4, y25, bTunnel)
  setBuildingAt(game, 5, y25, createBuilding('solar', 0))
  setBuildingAt(game, 4, y25 + 1, bExposed)
  setBuildingAt(game, 5, y25 + 1, createBuilding('solar', 0))
  for (let i = 0; i < 200; i++) {
    requiredAt(game.world.envTempGrid, y25)[4] = 80
    requiredAt(game.world.envTempGrid, y25 + 1)[4] = 80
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
    for (let dx = 0; dx < 4; dx++) setBuildingAt(game, lx + dx, ly, null)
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
    setBuildingAt(game, lx, ly, pbSm)
    setBuildingAt(game, lx + 1, ly, createBuilding('belt', 1))
    setBuildingAt(game, lx + 2, ly, createBuilding('belt', 1))
    setBuildingAt(game, lx + 3, ly, createBuilding('belt', 1))
    // Power & vent for smelter
    setBuildingAt(game, lx, ly - 1, createBuilding('vent', 0))
    setBuildingAt(game, lx, ly + 1, createBuilding('terminal', 0))
    setBuildingAt(game, lx + 1, ly + 1, createBuilding('solar', 0))
    setBuildingAt(game, lx + 2, ly + 1, createBuilding('solar', 0))
    setBuildingAt(game, lx + 3, ly + 1, createBuilding('solar', 0))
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
  setBuildingAt(game, 8, y25, bMeltTest)
  assert.ok(saveGame(game))
  assert.ok(loadGame(game))
  assert.ok(
    Math.abs((placed('belt', 8, y25).item?.meltProg || 0) - 0.63) < 0.01,
    `Suite 25b: meltProg preserved across local JSON save/load (got ${placed('belt', 8, y25).item?.meltProg})`,
  )
  assert.strictEqual(
    placed('insulated_belt', 4, y25).type,
    'insulated_belt',
    'Suite 25a: insulated_belt preserved across local JSON save/load',
  )
  const sc25 = await encodeSaveString(game)
  await decodeAndApplySaveString(game, sc25)
  assert.ok(
    Math.abs((placed('belt', 8, y25).item?.meltProg || 0) - 0.63) < 0.02,
    `Suite 25b: meltProg preserved across binary save string (got ${placed('belt', 8, y25).item?.meltProg})`,
  )
  assert.strictEqual(
    placed('insulated_belt', 4, y25).type,
    'insulated_belt',
    'Suite 25a: insulated_belt preserved across binary save string',
  )
  assert.strictEqual(
    placed('insulated_belt', 4, y25).item?.temp,
    -8,
    'Suite 25a: insulated_belt item temp preserved across binary save string',
  )

  // 25c. Bug #2: Heat conduction between two 100L water tanks via heat_pipe is timestep-independent (50ms vs 16.67ms)
  function runConductionTest(dt: number, steps: number) {
    const r = findClearRow(26)
    for (let x = 2; x <= 10; x++) {
      setBuildingAt(game, x, r, null)
      requiredAt(game.world.envTempGrid, r)[x] = 25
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
    setBuildingAt(game, 4, r, tHot)
    setBuildingAt(game, 5, r, hp)
    setBuildingAt(game, 6, r, tCold)
    for (let i = 0; i < steps; i++) stepSimulation(game, dt)
    const res = tCold.temp
    setBuildingAt(game, 4, r, null)
    setBuildingAt(game, 5, r, null)
    setBuildingAt(game, 6, r, null)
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
  const r3 = findClearRow(28)
  setBuildingAt(game, 4, r3, null)
  setBuildingAt(game, 6, r3, null)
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
  setBuildingAt(game, 4, r3, bIce25)
  assert.strictEqual(
    placeAt(game, 4, r3, 'storage', 1, true),
    true,
    'Suite 25d: Placing storage over belt succeeds',
  )
  const stAfter = placed('storage', 4, r3)
  assert.strictEqual(stAfter.items.length, 1, 'Suite 25d: Storage retains carried item')
  assert.strictEqual(
    evalSolidEntity(requiredAt(stAfter.items, 0)).fullName,
    '冰齿轮',
    'Suite 25d: Storage preserves ice gear mat (does NOT revert to iron)',
  )
  assert.strictEqual(
    evalSolidEntity(requiredAt(stAfter.items, 0)).meltC,
    0,
    'Suite 25d: Preserved ice gear retains meltC=0°C',
  )

  const pMix = createBuilding('pipe', 1)
  pMix.fluids = { water: 4, ch3oh: 3 }
  pMix.temp = 30
  syncLegacyFluidFields(pMix)
  setBuildingAt(game, 6, r3, pMix)
  assert.strictEqual(
    placeAt(game, 6, r3, 'valve', 1, true),
    true,
    'Suite 25d: Placing valve over pipe succeeds',
  )
  stepSimulation(game, 0.05)
  const vAfter = placed('valve', 6, r3)
  assert.ok(
    Math.abs((vAfter.fluids.water || 0) - 4) < 0.05 && Math.abs((vAfter.fluids.ch3oh || 0) - 3) < 0.05,
    `Suite 25d: Valve retains full 4L water + 3L ch3oh after simulation step (got water=${vAfter.fluids.water}, ch3oh=${vAfter.fluids.ch3oh})`,
  )
  game.runtime.creativeMode = false
})
