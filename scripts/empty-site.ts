import { createGame } from '@/core/state'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { makeEmptyGrid } from '@/world/grid'
import { setupStarterFactory } from '@/world/starter'

/** The player and regression scenarios start with the same scale,
 * deposits and terrain. No facility definitions live in this world. */
export function sandbox(liters = 1000) {
  const game = createGame({ random: () => 0.5 })
  setupStarterFactory(game, 'F-2026')
  game.world.grid = makeEmptyGrid()
  game.runtime.creativeMode = true
  game.world.space.liters = liters
  recomputePowerGrid(game)
  return game
}
