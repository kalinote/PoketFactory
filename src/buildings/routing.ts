import { buildingAt, cellId, opposite, planarPortFree, panelAt } from '@/world/space/geometry'
import { joint } from '@/world/space/lines'
import { isBelt } from './guards'
import { canBuildingOutputSolidToDir, resolveThroughBridge } from '@/buildings/connections'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building, Direction } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY } from '@/data/balance'
import { getBuildingAt, inBounds } from '@/world/grid'

export function getMergerSide(mergerDir: number, fromDir: number) {
  if (fromDir === rotate(mergerDir, 3)) return 'L'
  if (fromDir === rotate(mergerDir, 2)) return 'C'
  if (fromDir === rotate(mergerDir, 1)) return 'R'
  return null
}

export function getConnectedMergerSides(game: GameState, x: number, y: number, mergerDir: number) {
  const sides = [
    { side: 'L', d: rotate(mergerDir, 3) },
    { side: 'C', d: rotate(mergerDir, 2) },
    { side: 'R', d: rotate(mergerDir, 1) },
  ]
  const feedsInto = (sx: number, sy: number, src: Building | null, intoMe: number) =>
    canBuildingOutputSolidToDir(game, sx, sy, src, intoMe)
  const connected = []
  for (const { side, d } of sides) {
    const id = cellId(x, y, game.world.level)
    if (!planarPortFree(game.world.space, id, d) || panelAt(game.world.space, id, d)) continue
    const nx = x + DX[d]
    const ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = getBuildingAt(game, nx, ny)
    if (!nb) continue
    const intoMe = (d + 2) % 4
    if (nb.type === 'bridge') {
      const back = resolveThroughBridge(game, nx, ny, d)
      if (back && feedsInto(back.x, back.y, back.b, intoMe)) {
        connected.push(side)
      }
    } else if (feedsInto(nx, ny, nb, intoMe)) {
      connected.push(side)
    }
  }
  return connected
}

export function getBeltInputs(game: GameState, x: number, y: number) {
  const inputs: Direction[] = []
  const w = game.world,
    s = w.space,
    id = cellId(x, y, w.level)
  for (const d of DIRECTIONS) {
    const link = joint(s, id, d)
    if (link !== undefined) {
      const src = buildingAt(w, link)
      if (isBelt(src) && src.dir === opposite[d]) inputs.push(d)
      continue
    }
    if (!planarPortFree(s, id, d) || panelAt(s, id, d)) continue
    const nx = x + DX[d]
    const ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = getBuildingAt(game, nx, ny)
    if (!nb) continue
    const intoMe = (d + 2) % 4
    if (nb.type === 'bridge') {
      const back = resolveThroughBridge(game, nx, ny, d)
      if (back.b && canBuildingOutputSolidToDir(game, back.x, back.y, back.b, intoMe)) {
        inputs.push(d)
      }
    } else if (canBuildingOutputSolidToDir(game, nx, ny, nb, intoMe)) {
      inputs.push(d)
    }
  }
  return inputs
}
