import { test, expect } from 'vitest'
import { createGame } from '@/core/state'
import { mulberry32 } from '@/core/random'
import { setupStarterFactory } from '@/world/starter'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { stepSimulation } from '@/simulation/step'
import { createBuilding } from '@/buildings/factory'
import { buildCastMaterial } from '@/simulation/chemistry/materials'
import { runProductionLines } from './production-lines.mjs'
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

test('六条产线与 v1 的五个时间点一致，无需 DOM 或本地存储', () => {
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
  compare(actual, baseline, 'snapshot')
})
