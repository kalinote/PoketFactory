import type { Box } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { needsDrain } from './placement'
import { COSTS } from '@/data/buildings'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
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

export function demolishBox(game: GameState, box: Box) {
  const items = getBuildingsInBox(game, box)
  if (!items.length) return null
  if (items.some(({ b }) => needsDrain(game, b))) {
    game.emit({ type: 'toast', message: '批量拆除已取消 · 请先排空管道、储罐和设备缓冲' })
    return null
  }
  let totalRefund = 0
  let sumX = 0,
    sumY = 0
  for (const { x, y, b } of items) {
    totalRefund += game.runtime.creativeMode ? 0 : COSTS[b.type] || 0
    setBuildingAt(game, x, y, null)
    game.emit({ type: 'removed', x, y })
    game.emit({ type: 'spark', x: x + 0.5, y: y + 0.5, color: '#f87171' })
    sumX += x + 0.5
    sumY += y + 0.5
  }
  game.economy.coins += totalRefund
  game.emit({
    type: 'float',
    x: sumX / items.length,
    y: sumY / items.length,
    text: game.runtime.creativeMode ? `拆除 ${items.length}` : `+$${totalRefund}`,
    color: '#34d399',
  })
  recomputePowerGrid(game)
  game.emit({ type: 'demolish' })
  game.emit({ type: 'save' })
  game.emit({ type: 'hud' })
  return { count: items.length, totalRefund }
}
