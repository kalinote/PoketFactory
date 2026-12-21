import type { Box } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { getBuildingAt } from '@/world/grid'
export function getBoxBounds(box: Box) {
  return {
    minX: Math.min(box.x1, box.x2),
    maxX: Math.max(box.x1, box.x2),
    minY: Math.min(box.y1, box.y2),
    maxY: Math.max(box.y1, box.y2),
  }
}

export function getBuildingsInBox(game: GameState, box: Box | null) {
  if (!box) return []
  const { minX, maxX, minY, maxY } = getBoxBounds(box)
  const list = []
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const b = getBuildingAt(game, x, y)
      if (b) list.push({ x, y, b })
    }
  }
  return list
}
