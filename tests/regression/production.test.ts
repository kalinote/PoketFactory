import { test, expect } from 'vitest'
import { createGame } from '@/core/state'
import { mulberry32 } from '@/core/random'
import { setupStarterFactory } from '@/world/starter'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { stepSimulation } from '@/simulation/step'
import { createBuilding } from '@/buildings/factory'
import { buildCastMaterial } from '@/simulation/chemistry/materials'
import { runProductionLines } from './production-lines'
import baseline from '../fixtures/v1/production.json'

// Preserve array order and field names. Fractional measurements (°C, bar,
// kW, litres, seconds) tolerate only sub-nanounit floating point drift.
function compare(value: unknown, expected: unknown, path: string) {
  if (typeof expected === 'number' && !Number.isInteger(expected)) {
    expect(value, path).toBeCloseTo(expected, 9)
  } else if (expected && typeof expected === 'object') {
    expect(value, path).not.toBeNull()
    expect(Array.isArray(value), path).toBe(Array.isArray(expected))
    expect(Object.keys(value as object).sort(), path).toEqual(Object.keys(expected).sort())
    for (const [key, target] of Object.entries(expected)) {
      compare((value as Record<string, unknown>)[key], target, path + '.' + key)
    }
  } else {
    expect(value, path).toBe(expected)
  }
}

test('六条产线的五个时间点沿用 v1 基准，校验热回流和电解产量', () => {
  const game = createGame({ random: mulberry32(462) })
  setupStarterFactory(game, 'F-2026')
  const actual = runProductionLines({
    ...game.world,
    createBuilding,
    buildCastMaterial,
    step: (dt: number) => stepSimulation(game, dt),
    recomputePowerGrid: () => recomputePowerGrid(game),
    progress: () => ({
      coins: game.economy.coins,
      counts: game.economy.deliveredCounts,
      stage: game.progress.stageProg,
      supply: game.world.powerState.totalSupply,
      demand: game.world.powerState.totalDemand,
    }),
  })
  // SIM-1 includes gas inventory and the in-flight batch in heat capacity.
  // SIM-6 turbine losses now warm the neighbouring boiler. Keep the v1
  // fixture intact and independently derive oxygen from the 2:1 gas ratio.
  // SIM-R2 converts shaft work before grid rounding. Work in excess of
  // the rotor rating now heats the turbine tile instead of vanishing.
  // ENV-4 transfers heat between the surface and the finite gas layer.
  // The three temperatures shift by <0.01 °C over these 240 steps.
  // Generated power, boiled volume and all six production yields are unchanged.
  const expected = structuredClone(baseline)
  const temperatures = [
    [795.7926184728965, 599.975083898388, 25],
    [759.2208163087358, 599.5408938098072, 599.9514410730266],
    [760.5414112290036, 598.3679899302667, 598.9299097345076],
    [763.8683903471468, 596.3531747516811, 597.2217440878165],
    [766.1263016153363, 589.7101219283456, 592.1360466482543],
  ] as const
  for (const [i, frame] of expected.entries()) {
    const row = temperatures[i]
    if (!row) throw new Error('缺少温度基准')
    frame.smelting[0] = row[0]
    frame.steam[0] = row[1]
    frame.steam[4] = row[2]
    const [, hydrogen, oxygen] = frame.electrolysis as [number, { h2: number }, { o2: number }]
    oxygen.o2 = hydrogen.h2 / 2
  }
  compare(actual, expected, 'snapshot')
})
