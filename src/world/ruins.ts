import { createBuilding } from '@/buildings/factory'
import { DIRECTIONS, rotate } from '@/core/directions'
import { hashSeed, mulberry32 } from '@/core/random'
import type { Building, Direction, Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { COLS, DX, DY, ROWS } from '@/data/balance'
import { getBuildingAt, inBounds, keyOf, setBuildingAt } from './grid'

type Site = NonNullable<Building['relic']>
// Local coordinates face east. Require a clear plot, including
// missing segments, so the player can always reconnect the original line.
type Part = [number, number, Building['type'], Direction?]
const sites: Record<Site, Part[]> = {
  waterworks: [
    [-3, 0, 'pipe'],
    [-2, 0, 'pipe'],
    [0, 0, 'valve'],
    [1, 0, 'pipe'],
    [2, 0, 'tank'],
    [2, -1, 'pipe', 0],
    [2, 1, 'pipe', 2],
    [1, 1, 'pipe', 3],
  ],
  depot: [
    [-3, 0, 'storage'],
    [-2, 0, 'belt'],
    [0, 0, 'belt'],
    [1, 0, 'splitter'],
    [1, -1, 'belt'],
    [2, -1, 'storage'],
    [1, 1, 'belt'],
    [2, 1, 'storage'],
  ],
  foundry: [
    [-3, 0, 'belt'],
    [-2, 0, 'belt'],
    [0, 0, 'furnace'],
    [1, 0, 'belt'],
    [2, 0, 'belt'],
    [0, -1, 'heat_pipe', 0],
    [1, -1, 'heat_pipe'],
    [2, -1, 'heat_exchanger'],
    [0, 1, 'pipe', 2],
  ],
}

export function placeRuins(game: GameState) {
  const w = game.world
  const rng = mulberry32(hashSeed(w.mapSeed + '|ruins:1'))
  const centers: Position[] = []
  const clear = (x: number, y: number) => {
    const k = keyOf(x, y)
    return inBounds(x, y) && !w.obstacles[k] && !w.ores[k] && !getBuildingAt(game, x, y)
  }
  for (const site of ['waterworks', 'depot', 'foundry'] as const) {
    let best: (Position & { dir: Direction; score: number }) | undefined
    for (let y = 2; y < ROWS - 2; y++)
      for (let x = 2; x < COLS - 2; x++) {
        const radius = Math.hypot(x - w.hubOrigin.x - 1.5, y - w.hubOrigin.y - 1.5)
        if (radius < 14 || centers.some((c) => Math.hypot(x - c.x, y - c.y) < 11)) continue
        for (const dir of DIRECTIONS) {
          const dx = DX[dir],
            dy = DY[dir]
          const shore = w.obstacles[keyOf(x - 4 * dx, y - 4 * dy)] === 'water'
          const score = rng() + (site === 'waterworks' && shore ? 3 : 0) - Math.abs(radius - 18) * 0.055
          if (best && score <= best.score) continue
          let ok = true
          for (let i = -3; i <= 2 && ok; i++)
            for (let j = -1; j <= 1; j++) {
              if (!clear(x + i * dx - j * dy, y + i * dy + j * dx)) {
                ok = false
                break
              }
            }
          if (ok) best = { x, y, dir, score }
        }
      }
    if (!best) continue
    const { x, y, dir } = best
    centers.push({ x, y })
    for (const [i, j, type, facing = 1] of sites[site]) {
      const b = createBuilding(type, rotate(facing, dir - 1))
      b.relic = site
      if (b.type === 'furnace') {
        b.fuelInDir = rotate(b.dir, 2)
        b.fuelInMask = 1 << b.fuelInDir
      }
      setBuildingAt(game, x + i * DX[dir] - j * DY[dir], y + i * DY[dir] + j * DX[dir], b)
    }
  }
}
