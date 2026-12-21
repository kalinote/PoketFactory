import { isIncomingBeltAt } from '@/buildings/connections'
import { isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { getPortFilterList } from '@/buildings/ports'
import type { TankStats } from '@/buildings/tanks'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import type { Tank } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY } from '@/data/balance'
import { isItemId, type ItemId } from '@/data/items'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { getBuildingAt, inBounds } from '@/world/grid'

const finished = new Set<ItemId>(['iron_ingot', 'copper_ingot', 'gear', 'circuit', 'core'])

export function sendTankSolids(game: GameState, x: number, y: number, tank: Tank, stats: TankStats) {
  for (let i = 0; i < tank.solids.length && tank.outputQueue.length < 6;) {
    if (finished.has(requiredAt(tank.solids, i).type)) tank.outputQueue.push(...tank.solids.splice(i, 1))
    else i++
  }
  if (!tank.outputQueue.length) return
  const outlets = []
  const claimed = new Set<ItemId>()
  for (const tile of [{ x, y, b: tank }, ...stats.exts]) {
    for (const d of DIRECTIONS) {
      if (isPortClosed(tile.b, d) || tile.b.topPortMask & (1 << d)) continue
      const nx = tile.x + DX[d],
        ny = tile.y + DY[d]
      if (!inBounds(nx, ny)) continue
      const nb = getBuildingAt(game, nx, ny)
      if (isTankBuilding(nb) || nb?.type === 'tank_ext' || isIncomingBeltAt(game, nx, ny, d)) continue
      const filter = getPortFilterList(tile.b, d).filter(isItemId)
      for (const key of filter) claimed.add(key)
      outlets.push({ nx, ny, d, filter })
    }
  }
  // 先走指定出口，再让未设置过滤器的出口接收未被认领的物品。
  for (const dedicated of [true, false]) {
    for (const { nx, ny, d, filter } of outlets) {
      if (!tank.outputQueue.length) return
      if (filter.length > 0 !== dedicated) continue
      const index = tank.outputQueue.findIndex(({ type }) =>
        dedicated ? filter.includes(type) : !claimed.has(type),
      )
      if (index < 0) continue
      const item = requiredAt(tank.outputQueue, index)
      if (tryInsertItem(game, nx, ny, item.type, d, item.temp ?? tank.temp, item.mat))
        tank.outputQueue.splice(index, 1)
    }
  }
}
