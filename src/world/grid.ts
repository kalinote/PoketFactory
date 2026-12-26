import type { Building, Grid } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { COLS, ROWS } from '@/data/balance'

import { cutJoints } from './space/lines'
import { cellId, solid, naturalRock, DOWN, panelAt } from './space/geometry'
export function inBounds(x: number, y: number) {
  return x >= 0 && x < COLS && y >= 0 && y < ROWS && Number.isInteger(x) && Number.isInteger(y)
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

export function getBuildingAt(game: GameState, x: number, y: number): Building | null {
  return game.world.grid[y]?.[x] ?? null
}

export function setBuildingAt(game: GameState, x: number, y: number, b: Building | null) {
  const row = game.world.grid[y]
  if (!row || !inBounds(x, y)) throw new RangeError('建筑超出地图边界')
  row[x] = b
  const w = game.world
  if (w.preview) return
  if (!b) cutJoints(w.space, cellId(x, y, w.level))
  if (w.level !== 0) {
    if (b) {
      w.space.levels.set(w.level, w)
      w.space.enabled = true
    } else if (!w.grid.some((line) => line.some(Boolean))) w.space.levels.delete(w.level)
  }
  w.space.revision++
}

export function getObstacle(game: GameState, x: number, y: number) {
  const w = game.world
  if ((w.space.enabled || w.level !== 0) && inBounds(x, y)) {
    const id = cellId(x, y, w.level)
    if (solid(w, id)) return naturalRock(w, id) ? 'rock' : 'earth'
    if (w.space.changed.has(id)) return null
    // A backfilled bed or a deck occupies the old shoreline. Keep the
    // original map mask for restoration, but use the new footing in play.
    if (w.level === 0 && w.space.hydrology?.beds.has(id)) {
      const bed = cellId(x, y, -1)
      if ((w.space.changed.has(bed) && solid(w, bed)) || panelAt(w.space, id, DOWN)) return null
    }
  }
  return w.obstacles[keyOf(x, y)] || null
}

export function parseKey(key: string): [number, number] {
  const [x, y] = key.split(',').map(Number)
  if (x === undefined || y === undefined || !inBounds(x, y)) throw new RangeError('地图坐标无效')
  return [x, y]
}
