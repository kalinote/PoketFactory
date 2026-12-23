import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import type { GameState } from '@/core/types/game'
import { stepSimulation } from '@/simulation/step'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { checkpoint, experiment } from './experiment'
import { CHEMICAL_REACTIONS } from '@/data/reactions'

// An initially ignited gas reactor drives a separate endothermic charge.
// Both heaters stay disabled throughout the experiment.
test('放热腔隔壁补热，供料与导热面控制吸热反应，停止传热后暂停，接通后继续', async () => {
  const { g, x, y } = experiment(4, 3)
  const left = Object.assign(createBuilding('smelter', 1), { chamberTemp: 870, targetTempC: 0 })
  const right = Object.assign(createBuilding('smelter', 1), { chamberTemp: 190, targetTempC: 0 })
  setBuildingAt(g, x, y, left)
  setBuildingAt(g, x + 1, y, createBuilding('heat_pipe', 1))
  setBuildingAt(g, x + 2, y, right)
  setBuildingAt(g, x, y + 1, createBuilding('vent', 2))
  setBuildingAt(g, x + 2, y + 1, createBuilding('vent', 2))
  function measure(world: GameState, seconds: number, connected = true, fuel = true) {
    const hot = getBuildingAt(world, x, y),
      cold = getBuildingAt(world, x + 2, y),
      wall = getBuildingAt(world, x + 1, y)
    if (hot?.type !== 'smelter' || cold?.type !== 'smelter' || wall?.type !== 'heat_pipe')
      throw new Error('腔体丢失')
    wall.closedMask = connected ? 0 : 15
    let heat = 0,
      generated = 0,
      product = 0,
      contaminated = false,
      wrongReaction = false
    const rule = CHEMICAL_REACTIONS.methanol_reforming!
    for (let t = 0; t < seconds * 30; t++) {
      if (fuel && !hot.activeRuleId && hot.chamberTemp < 830 && !(hot.gasesIn.o2 ?? 0))
        pushFluidToTarget(world, x, y, 1, { h2: 680, o2: 340 }, 1020, 25)
      // Preheat before injecting the charge. A cold open chamber vents
      // unreacted steam and boils off methanol instead of reserving them.
      if (!cold.activeRuleId && !cold.ch3ohInL && cold.chamberTemp >= (rule.minTempC ?? 0) + 1) {
        pushFluidToTarget(world, x + 2, y, 1, { steam: 450 }, 450, 25)
        pushFluidToTarget(world, x + 2, y, 1, { ch3oh: 1 }, 1, 25)
      }
      stepSimulation(world, 1 / 30)
      heat += ((cold.thermal?.incoming ?? 0) * (cold.thermal?.capacity ?? 0)) / 30
      generated += ((hot.thermal?.reaction ?? 0) * (hot.thermal?.capacity ?? 0)) / 30
      product += ((cold.thermal?.reaction ?? 0) * (cold.thermal?.capacity ?? 0)) / 30 / rule.heatPerBatch!
      wrongReaction ||= !!(cold.thermal?.reaction && cold.lastRuleId !== rule.id)
      contaminated ||= !!(cold.gasesIn.o2 || cold.gasOutBuf.o2 || hot.gasOutBuf.co2 || hot.ch3ohInL)
    }
    expect(wrongReaction).toBe(false)
    expect(contaminated).toBe(false)
    expect(cold.thermal?.heating).toBe(0)
    expect(hot.thermal?.heating).toBe(0)
    return {
      heat: heat / seconds,
      generated: generated / seconds,
      rate: product / seconds,
      hot: hot.chamberTemp,
      cold: cold.chamberTemp,
    }
  }
  const startup = measure(g, 15)
  const saved = await checkpoint(g)
  const steady = measure(g, 10)
  const copies = saved.map((s) => measure(s, 10))
  const lower = measure(g, 2, true, false)
  const residual = measure(g, 36, false)
  const stopped = measure(g, 5, false)
  const warming = measure(g, 15)
  const resumed = measure(g, 10)
  expect(startup.cold).toBeGreaterThan(260)
  expect(steady.generated).toBeGreaterThan(0)
  expect(steady.heat).toBeGreaterThan(0)
  expect(steady.rate).toBeGreaterThan(0.1)
  for (const copy of copies) {
    expect(copy.hot).toBeCloseTo(steady.hot, 1)
    expect(copy.cold).toBeCloseTo(steady.cold, 1)
    expect(copy.rate).toBeCloseTo(steady.rate, 4)
  }
  expect(lower.generated).toBeLessThan(steady.generated)
  expect(lower.heat).toBeLessThan(steady.heat)
  expect(lower.hot).toBeLessThan(steady.hot)
  expect(residual.heat).toBe(0)
  expect(residual.rate).toBeGreaterThan(0)
  expect(stopped.heat).toBe(0)
  expect(stopped.cold).toBeLessThan(260)
  expect(stopped.rate).toBeCloseTo(0, 4)
  expect(warming.cold).toBeGreaterThan(stopped.cold)
  expect(resumed.heat).toBeGreaterThan(0)
  expect(resumed.rate).toBeGreaterThan(0.1)
}, 120000)
