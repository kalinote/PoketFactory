import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { ITEMS } from '@/data/items'
import { DX, DY, MINER_TIME } from '@/data/balance'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getOre } from '@/world/grid'

export function stepMiner(game: GameState, x: number, y: number, b: Building<'miner'>, dt: number) {
  const ore = getOre(game, x, y)
  if (!ore) {
    recordBuildingWork(b, dt, false, '无矿脉')
    return
  }
  const pFactor = b.powered ? b.powerRatio : 0
  let working = false
  if (!b.outputItem && pFactor > 0) {
    working = true
    b.timer += dt * pFactor
    if (b.timer >= MINER_TIME) {
      b.timer = 0
      b.outputItem = ore
      game.emit({ type: 'produced', station: 'miner', x, y, color: ITEMS[ore].color })
    }
  }
  if (b.outputItem) {
    const nx = x + DX[b.dir]
    const ny = y + DY[b.dir]
    if (tryInsertItem(game, nx, ny, b.outputItem, b.dir)) {
      b.outputItem = null
      working = pFactor > 0
    }
  }
  const tag = !b.powered
    ? '未供电'
    : pFactor <= 0
      ? '电网停电'
      : working
        ? pFactor < 1
          ? '电力不足'
          : '采矿中'
        : '出口堵塞'
  recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag)
}
