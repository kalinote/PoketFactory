import { describe, expect, it } from 'vitest'
import { createGame } from '@/core/state'
import type { GameEvent } from '@/core/types/game'
import { COSTS } from '@/data/buildings'
import { extendPath } from '@/world/drag'
import { getBuildingAt, makeEmptyGrid } from '@/world/grid'
import { demolishBox } from '@/world/selection'
import { placeAt } from '@/world/placement'
import { createBuilding } from '@/buildings/factory'
import { isPortClosed } from '@/buildings/masks'

function emptyWorld() {
  const events: GameEvent[] = []
  const game = createGame({ emit: (event) => events.push(event) })
  game.world.grid = makeEmptyGrid()
  return { game, events }
}

describe('铺设和拆除指令', () => {
  it('拖过多格时沿两轴补齐转角，按实际放置扣款，整段一次保存', () => {
    const { game, events } = emptyWorld()
    const initial = game.economy.coins
    extendPath(game, 'belt', { x: 1, y: 1 }, { x: 3, y: 3 }, null)
    expect(getBuildingAt(game, 1, 1)).toMatchObject({ type: 'belt', dir: 1 })
    expect(getBuildingAt(game, 2, 1)?.dir).toBe(1)
    expect(getBuildingAt(game, 3, 1)?.dir).toBe(2)
    expect(getBuildingAt(game, 3, 2)?.dir).toBe(2)
    expect(getBuildingAt(game, 3, 3)?.dir).toBe(2)
    expect(game.economy.coins).toBe(initial - 5 * COSTS.belt)
    expect(events.filter((e) => e.type === 'save')).toHaveLength(1)
  })
  it.each(['belt', 'pipe', 'heat_pipe'] as const)('停留时保留 %s 交点，沿原方向继续才架桥', (tool) => {
    const { game } = emptyWorld()
    game.runtime.creativeMode = true
    expect(placeAt(game, 3, 2, tool, 0)).toBe(true)
    const cross = extendPath(game, tool, { x: 1, y: 2 }, { x: 3, y: 2 }, null)
    expect(cross).not.toBeNull()
    expect(getBuildingAt(game, 3, 2)).toMatchObject({ type: tool, dir: 0 })
    extendPath(game, tool, { x: 3, y: 2 }, { x: 4, y: 2 }, cross)
    expect(getBuildingAt(game, 3, 2)?.type).toBe('bridge')
    expect(getBuildingAt(game, 4, 2)?.type).toBe(tool)
  })
  it('同压并行管道保持隔离，最后的端口掩码在保存时已经就绪', () => {
    const { game } = emptyWorld()
    extendPath(game, 'pipe', { x: 1, y: 1 }, { x: 4, y: 1 }, null)
    const masks: number[] = []
    game.emit = (event) => {
      if (event.type === 'save') masks.push(getBuildingAt(game, 4, 2)?.closedMask ?? -1)
    }
    extendPath(game, 'pipe', { x: 1, y: 2 }, { x: 4, y: 2 }, null)
    expect(masks).toEqual([1])
    for (let x = 1; x <= 4; x++) {
      const pipe = getBuildingAt(game, x, 2)
      if (!pipe) throw new Error('缺少管道')
      expect(isPortClosed(pipe, 0)).toBe(true)
      expect(isPortClosed(pipe, 1)).toBe(false)
      expect(isPortClosed(pipe, 3)).toBe(false)
    }
    extendPath(game, 'pipe', { x: 4, y: 2 }, { x: 4, y: 1 }, null)
    expect(getBuildingAt(game, 4, 2)?.closedMask).toBe(0)
  })
  it('反向框选只拆除框内建筑，普通模式原价退款，重复提交无效', () => {
    const { game, events } = emptyWorld()
    const initial = game.economy.coins
    placeAt(game, 0, 0, 'solar', 0)
    placeAt(game, 1, 0, 'storage', 0)
    placeAt(game, 2, 0, 'pipe', 1)
    events.length = 0
    const selection = { x1: 1, y1: 1, x2: 0, y2: 0 }
    expect(demolishBox(game, selection)).toEqual({ count: 2, totalRefund: COSTS.solar + COSTS.storage })
    expect(game.economy.coins).toBe(initial - COSTS.pipe)
    expect(getBuildingAt(game, 2, 0)).toEqual(createBuilding('pipe', 1))
    expect(demolishBox(game, selection)).toBeNull()
    expect(events.filter((event) => event.type === 'save')).toHaveLength(1)
  })
  it('创造模式拆建不改变资金，越界拖动不写入网格', () => {
    const { game } = emptyWorld()
    game.runtime.creativeMode = true
    const initial = game.economy.coins
    extendPath(game, 'belt', { x: 0, y: 0 }, { x: 1, y: 0 }, null)
    extendPath(game, 'belt', { x: 1, y: 0 }, { x: 49, y: 0 }, null)
    expect(getBuildingAt(game, 2, 0)).toBeNull()
    expect(demolishBox(game, { x1: 0, x2: 1, y1: 0, y2: 0 })).toEqual({ count: 2, totalRefund: 0 })
    expect(game.economy.coins).toBe(initial)
  })
})
