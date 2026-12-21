import { canBuildingOutputSolidToDir, resolveThroughBridge } from '@/buildings/connections'
import { isBelt } from '@/buildings/guards'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY } from '@/data/balance'
import { getBuildingAt, inBounds } from '@/world/grid'

export function rotateMaskCW(mask: number) {
  let out = 0
  for (const d of DIRECTIONS) {
    if (mask & (1 << d)) out |= 1 << ((d + 1) % 4)
  }
  return out
}

export function getStorageForcedInputMask(game: GameState, x: number, y: number) {
  let forced = 0
  for (const d of DIRECTIONS) {
    const nx = x + DX[d]
    const ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = getBuildingAt(game, nx, ny)
    if (nb && isBelt(nb) && nb.dir === (d + 2) % 4) {
      forced |= 1 << d
    }
  }
  return forced
}

export function getEffectiveStorageOutMask(game: GameState, x: number, y: number, b: Building<'storage'>) {
  const base = typeof b.outMask === 'number' ? b.outMask : 1 << (b.dir & 3)
  return base & ~getStorageForcedInputMask(game, x, y) & ~(b.closedMask || 0)
}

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
  const inputs = []
  for (const d of DIRECTIONS) {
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
