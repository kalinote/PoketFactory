import { COLS, ROWS } from '@/data/balance'

// ===== Grid Helpers =====
export function inBounds(x, y) {
  return x >= 0 && x < COLS && y >= 0 && y < ROWS
}

export function keyOf(x, y) {
  return x + ',' + y
}

export function isHub(game, x, y) {
  return game.world.hubTiles.has(keyOf(x, y))
}

export function getOre(game, x, y) {
  return game.world.ores[keyOf(x, y)] || null
}

export function makeEmptyGrid() {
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
