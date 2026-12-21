import type { Grid } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { COLS, ROWS } from '@/data/balance'

// ===== Grid Helpers =====
export function inBounds(x: number, y: number) {
  return x >= 0 && x < COLS && y >= 0 && y < ROWS
}

export function keyOf(x: number, y: number) {
  return x + ',' + y
}

export function isHub(game: GameState, x: number, y: number) {
  return game.world.hubTiles.has(keyOf(x, y))
}

export function getOre(game: GameState, x: number, y: number) {
  return game.world.ores[keyOf(x, y)] || null
}

export function makeEmptyGrid(): Grid {
  const g = []
  for (let y = 0; y < ROWS; y++) {
    const row = []
    for (let x = 0; x < COLS; x++) {
      row.push(null)
    }
    g.push(row)
  }
  return g
}
