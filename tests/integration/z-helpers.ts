import type { GameState } from '@/core/types/game'
import { stepSimulation } from '@/simulation/step'
import { waterAt } from '@/world/space/geometry'
export * from '../../scripts/z-labs'

export function run(g: GameState, seconds: number, dt = 1 / 30) {
  for (let i = 0; i < Math.round(seconds / dt); i++) stepSimulation(g, dt)
}
export function sumWater(g: GameState, ids?: number[]) {
  const s = g.world.space
  return (ids ?? Array.from(s.water.keys())).reduce((n, id) => n + waterAt(s, id), 0)
}

// Set Z_METRICS=1 to reproduce the readings in the acceptance report.
export function measureLab(test: string, values: Record<string, number | undefined>) {
  if (process.env.Z_METRICS === '1') console.info('Z-LAB', test, JSON.stringify(values))
}
