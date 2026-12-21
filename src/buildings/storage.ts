import { isBelt } from '@/buildings/guards'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY } from '@/data/balance'
import { getBuildingAt, inBounds } from '@/world/grid'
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
