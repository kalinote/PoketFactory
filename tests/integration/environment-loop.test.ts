import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import type { GameState } from '@/core/types/game'
import { HEAT_TO_KW } from '@/data/balance'
import { stepSimulation } from '@/simulation/step'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { sampleMedium } from '@/simulation/environment/media'
import { getBuildingAt, getObstacle, setBuildingAt } from '@/world/grid'
import { checkpoint, experiment } from './experiment'

// South bank of the same lake on F-2026. The first trap faces north
// to drain into the pump tile or south to send water to the far bank.
//  13           17
//  lake ~~~~~~ pump → pipe ⟷ heat pipe ⟷ hot die
//  ↑             ↕     ↓
//  trap         trap ← pipe
//  └─────────────┘
test('循环冷却，回排口移至取水口后进水升温，移回远岸后恢复', async () => {
  const { g } = experiment()
  expect(getObstacle(g, 17, 4)).toBe('water')
  expect(getObstacle(g, 13, 4)).toBe('water')
  setBuildingAt(g, 17, 4, createBuilding('pump', 1))
  setBuildingAt(g, 18, 3, createBuilding('terminal', 1))
  setBuildingAt(g, 19, 3, createBuilding('solar', 1))
  setBuildingAt(g, 18, 4, createBuilding('insulated_pipe', 1))
  setBuildingAt(g, 19, 4, createBuilding('heat_pipe', 1))
  setBuildingAt(g, 20, 4, createBuilding('caster', 1))
  setBuildingAt(g, 18, 5, createBuilding('insulated_pipe', 1))
  for (let x = 13; x <= 17; x++) setBuildingAt(g, x, 6, createBuilding('insulated_pipe', 1))
  setBuildingAt(g, 13, 5, createBuilding('steam_trap', 0))
  setBuildingAt(g, 17, 5, createBuilding('steam_trap', 2))
  recomputePowerGrid(g)
  function measure(world: GameState, seconds: number) {
    const load = getBuildingAt(world, 20, 4),
      conduit = getBuildingAt(world, 19, 4)
    if (load?.type !== 'caster' || conduit?.type !== 'heat_pipe') throw new Error('冷端缺失')
    // Pump and outlet now have different capacities. Include the change
    // in pipe stock over each sampling window, even in steady operation.
    const stock = () =>
      world.world.grid.flat().reduce((n, b) => n + (b?.type === 'insulated_pipe' ? b.volL : 0), 0)
    const initial = stock()
    const steps = seconds * 30
    let water = 0,
      returned = 0,
      cooling = 0,
      inlet = 0
    for (let t = 0; t < steps; t++) {
      load.temp = 350
      inlet += sampleMedium(world, 17, 4, true).temp / steps
      stepSimulation(world, 1 / 30)
      water += world.world.boundaryFlow.waterL
      returned += world.world.boundaryFlow.returnL
      if (conduit.thermal?.to === 3)
        cooling += (conduit.thermal.outgoing * conduit.thermal.capacity * HEAT_TO_KW) / steps
    }
    return {
      retained: (stock() - initial) / seconds,
      water: water / seconds,
      returned: returned / seconds,
      cooling,
      inlet,
    }
  }
  function pointOutlet(dir: 0 | 2) {
    const trap = getBuildingAt(g, 17, 5)
    if (trap?.type !== 'steam_trap') throw new Error('排液口丢失')
    trap.dir = dir
  }
  const startup = measure(g, 60)
  const far = measure(g, 30)
  const [control] = await checkpoint(g)
  pointOutlet(0)
  const heating = measure(g, 40)
  const states = await checkpoint(g)
  const near = measure(g, 15)
  const references = states.map((world) => measure(world, 15))
  const remote = measure(control, 55)
  pointOutlet(2)
  const recovery = measure(g, 40)
  const restored = measure(g, 15)
  expect(startup.returned).toBeGreaterThan(0)
  for (const period of [far, near, remote, restored]) {
    expect(period.water).toBeCloseTo(125, 2)
    expect(period.returned + period.retained).toBeCloseTo(period.water, 5)
    expect(period.cooling).toBeGreaterThan(0)
  }
  expect(heating.inlet).toBeGreaterThan(far.inlet)
  expect(near.inlet).toBeGreaterThan(remote.inlet + 0.2)
  expect(near.cooling).toBeLessThan(remote.cooling - 0.2)
  for (const copy of references) {
    expect(copy.inlet).toBeCloseTo(near.inlet, 1)
    expect(copy.cooling).toBeCloseTo(near.cooling, 0)
    expect(copy.returned).toBeCloseTo(near.returned, 2)
  }
  expect(recovery.inlet).toBeLessThan(near.inlet)
  expect(Math.abs(restored.inlet - remote.inlet)).toBeLessThan(0.1)
  expect(restored.cooling).toBeGreaterThan(near.cooling)
  expect(restored.cooling).toBeCloseTo(remote.cooling, 0)
}, 120000)
