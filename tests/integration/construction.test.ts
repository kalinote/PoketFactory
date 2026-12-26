import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import { createBuilding } from '@/buildings/factory'
import type { GameState } from '@/core/types/game'
import { cellId, solid, siteOf } from '@/world/space/geometry'
import { columnAt, pickFaces } from '@/world/space/surface'
import { editSpace } from '@/world/space/edit'
import { plan, type Work } from '@/world/space/plan'
import { atLevel } from '@/world/space/levels'
import { makeEmptyGrid, setBuildingAt } from '@/world/grid'

const start = { x: 10, y: 10 },
  end = { x: 13, y: 12 }
const origin = cellId(10, 10, 0)
function job(g: GameState, args: Partial<Work> = {}) {
  return plan(g.world, {
    tool: 'dig',
    start,
    end,
    level: g.world.level,
    layers: 2,
    target: -2,
    dir: 0,
    material: 'iron',
    height: 0.05,
    span: 0,
    thickness: 1,
    opening: 1,
    fitting: 'wall',
    ...args,
  })
}
function build(g: GameState, args: Partial<Work> = {}) {
  const batch = job(g, args)
  expect([...batch.blocked]).toEqual([])
  const result = editSpace(g, batch.edits)
  if (!result.ok) throw Error(result.reason)
  return result
}
test('地表直接挖掘 4 × 3 × 2，预览与原子提交同价，撤销恢复气体、资金和世界状态', () => {
  const g = createGame()
  g.economy.coins = 144
  const { edits } = job(g)
  const preview = editSpace(g, edits, true)
  expect(preview).toMatchObject({ count: 24, cost: 24 })
  expect(g.economy.coins).toBe(144)
  expect(g.world.space.changed.size).toBe(0)
  if (!preview.ok) throw Error()
  expect(columnAt(preview.draft!, 10, 10).bed).toBe(-2)
  const result = build(g)
  expect(g.economy.coins).toBe(120)
  expect(result.undo?.()).toBe(true)
  expect(g.economy.coins).toBe(144)
  expect(g.world.space.changed.size + g.world.media.size).toBe(0)
  expect(g.world.space.enabled).toBe(false)
  build(g)
  expect(job(g, { layers: 1 }).edits.map((e) => siteOf(e.cell).z)).toEqual(Array(12).fill(-3))
  expect(build(g, { layers: 1 })).toMatchObject({ count: 12, cost: 12 })
  expect(columnAt(g.world, 11, 11).bed).toBe(-3)
})
test('标高逐列计算，已低于目标不回填。地表岩石从凸起面开始', () => {
  const g = createGame()
  g.economy.coins = 144
  const p = { x: 11, y: 10 },
    q = { x: 12, y: 10 }
  build(g, { start: p, end: p, layers: 1 })
  build(g, { start: q, end: q, layers: 3 })
  const batch = job(g, { toHeight: true, end: q })
  expect(batch.edits.map((e) => siteOf(e.cell).z)).toEqual([-1, -2, -2])
  expect(batch.skipped.size).toBe(1)
  g.world.obstacles['10,10'] = 'rock'
  expect(job(g, { end: start }).edits.map((e) => e.cell)).toEqual([origin, cellId(10, 10, -1)])
})
test('掘进保留覆盖层，竖向不跳过空洞、设备和板，越界及支撑冲突不允许部分提交', () => {
  const g = createGame()
  g.economy.coins = 144
  build(atLevel(g, -2), { tool: 'dig', layers: 1, end: start })
  expect(solid(g.world, cellId(10, 10, -1))).toBe(true)
  expect(job(g).blocked.size).toBe(1)
  expect(job(g, { layers: 9 }).blocked.size).toBe(12)
  const p = { x: 12, y: 10 }
  build(g, { tool: 'floor', start: p, end: p })
  g.world.grid = makeEmptyGrid()
  setBuildingAt(g, 11, 10, createBuilding('storage', 0))
  expect(job(g).blocked.size).toBe(3)
  const n = g.economy.coins
  const fail = editSpace(g, [
    { action: 'dig', cell: cellId(8, 8, -1) },
    { action: 'dig', cell: cellId(11, 10, -1) },
  ])
  expect(fail.ok).toBe(false)
  expect(solid(g.world, cellId(8, 8, -1))).toBe(true)
  expect(g.economy.coins).toBe(n)
})
test('底板、两层四壁和盖子独立计量。只选命中面，墙角列出两面，揭顶不改变密封', () => {
  const g = createGame()
  g.economy.coins = 300
  expect(build(g, { tool: 'floor' }).count).toBe(12)
  expect(build(g, { tool: 'rim' }).count).toBe(28)
  expect(job(g, { tool: 'wall' }).edits.length).toBe(0)
  expect(build(g, { tool: 'roof', level: 1 }).count).toBe(12)
  expect(columnAt(g.world, 10, 10, 1).bed).toBe(2)
  expect(columnAt(g.world, 10, 10, 1, true).bed).toBe(0)
  expect(pickFaces(g.world, 10, 10, 0.5, 0.04)).toEqual([{ cell: origin, dir: 0 }])
  expect(pickFaces(g.world, 10, 10, 0.04, 0.04)).toHaveLength(2)
  expect(pickFaces(g.world, 10, 10, 0.5, 0.5)).toEqual([{ cell: origin, dir: 5 }])
  expect(g.world.space.panels.size).toBe(52)
})
