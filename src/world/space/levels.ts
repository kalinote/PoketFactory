import type { GameState, WorldState } from '@/core/types/game'
import { AMBIENT_TEMP, COLS, ROWS } from '@/data/balance'
import { makeEmptyGrid } from '../grid'
import { ground } from './geometry'

function plane(value: number) {
  return Array.from({ length: ROWS }, () => Array<number>(COLS).fill(value))
}
/** A lens for planar machinery. No level is retained merely by viewing it.
 * The surface owns the shared map, spatial inventory and atmosphere. */
export function atLevel(game: GameState, z: number): GameState {
  const w = ground(game.world)
  if (!Number.isInteger(z) || z < w.space.minZ || z > w.space.maxZ) throw new RangeError('超出可用高度')
  if (z === game.world.level) return game
  if (!z) return { ...game, world: w }
  const layer = w.space.levels.get(z)
  if (layer) return { ...game, world: layer }
  const world: WorldState = {
    ...w,
    level: z,
    surface: w,
    grid: makeEmptyGrid(),
    hubTiles: new Set(),
    ores: {},
    obstacles: {},
    envTempGrid: plane(AMBIENT_TEMP),
    envWindBoost: plane(0),
    envWindDir: plane(-1),
    powerState: { networks: [], links: [], totalSupply: 0, totalDemand: 0 },
  }
  return { ...game, world }
}

export function occupiedLevels(w: WorldState) {
  return [ground(w), ...Array.from(w.space.levels.values()).sort((a, b) => a.level - b.level)]
}
