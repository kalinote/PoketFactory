import type { GameState } from '@/core/types/game'
import { addMoles, molesPerUnit } from '@/simulation/fluid/balance'
import type { Amounts } from '@/core/types/material'
import { liquidRules } from '@/data/phase'
import { boilAt as boiling } from '@/simulation/space/phase'
import { stepSimulation } from '@/simulation/step'
import { liquidAt } from '@/world/space/geometry'
export * from '../../scripts/z-labs'
export const waterRule = liquidRules.get('water')!
export const boilAt = (pressure: number) => boiling(waterRule, pressure)

export function run(g: GameState, seconds: number, dt = 1 / 30) {
  for (let i = 0; i < Math.round(seconds / dt); i++) stepSimulation(g, dt)
}
export function sumWater(g: GameState, ids?: number[]) {
  const s = g.world.space
  return (ids ?? Array.from(s.liquids.keys())).reduce((n, id) => n + liquidAt(s, id), 0)
}

// Set Z_METRICS=1 to reproduce the readings in the acceptance report.
export function measureLab(test: string, values: Record<string, number | undefined>) {
  if (process.env.Z_METRICS === '1') console.info('Z-LAB', test, JSON.stringify(values))
}
// A dissolved gas adds SL to the receiving vessel after desorption.
// Compare water moles on both sides, including solvent bound in solution.
export function waterEquivalent(...maps: (Amounts | undefined)[]) {
  const moles: Amounts = {}
  for (const map of maps) if (map) addMoles(moles, map)
  return (moles.h2o ?? 0) / molesPerUnit('water')
}
export function evaporatedWater(g: GameState) {
  const m = g.world.space.materials
  return (m.vaporized.water ?? 0) - (m.condensed.water ?? 0)
}
