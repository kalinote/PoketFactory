import { expect, test } from 'vitest'
import { RoutePlan } from '@/world/plan'
import { at, build, lab, place } from './z-helpers'
import { heightOf, siteOf, buildingAt } from '@/world/space/geometry'
import { getBuildingAt } from '@/world/grid'
import { unsupported } from '@/world/space/support'
import { checkpoint } from './experiment'
import { injectLiquid } from '@/simulation/space/liquid'
import type { DragTool } from '@/world/drag'
import type { RouteMode } from '@/world/routing/profile'

function pit(width: number, depth = 2, rise = 0) {
  const g = lab()
  g.world.ores = {}
  g.world.obstacles = {}
  g.world.hubTiles.clear()
  build(
    g,
    Array.from({ length: width }, (_, x) =>
      Array.from({ length: depth }, (_, z) => ({ action: 'dig' as const, cell: at(x + 1, 0, -1 - z) })),
    ).flat(),
  )
  if (rise)
    build(
      g,
      Array.from({ length: rise }, (_, z) => ({ action: 'fill' as const, cell: at(width + 1, 0, z) })),
    )
  return g
}
function route(
  g: ReturnType<typeof lab>,
  length: number,
  tool: DragTool = 'pipe',
  mode: RouteMode = 'auto',
  reverse = false,
) {
  const plan = new RoutePlan(g, tool, mode),
    a = siteOf(at()),
    b = siteOf(at(length))
  plan.add(reverse ? b : a, reverse ? a : b)
  return plan
}
test.each([
  [3, 0],
  [4, 1],
  [7, 1],
  [8, 2],
  [14, 2],
  [15, 3],
])('ZR-3 宽 %i 的同高坑需要 %i 根柱，反向拖动相同', (width, count) => {
  const g = pit(width!)
  const a = route(g, width! + 1),
    b = route(g, width! + 1, 'pipe', 'auto', true)
  expect(a.reason(g)).toBe('')
  expect(a.order!.posts.size).toBe(count)
  expect([...a.order!.posts.keys()].sort()).toEqual([...b.order!.posts.keys()].sort())
  expect(a.commit(g)).toBe(true)
  expect(unsupported(g.world)).toBeNull()
})
test.each(['pipe', 'hp_pipe', 'insulated_pipe', 'heat_pipe', 'belt', 'insulated_belt'] as const)(
  'ZR-3 %s 七格坑向上三层，反拖保持标高和柱位，保存与撤销',
  async (tool) => {
    const g = pit(7, 4, 3)
    g.runtime.creativeMode = false
    g.economy.coins = 400
    const up = route(g, 8, tool)
    const down = route(g, 8, tool, 'auto', true)
    expect(up.reason(g)).toBe('')
    expect(up.order!.ids.map(heightOf)).toEqual([0, 0, 1, 1, 2, 2, 2, 3, 3])
    expect([...down.order!.ids].reverse()).toEqual(up.order!.ids)
    expect([...up.order!.posts.keys()]).toEqual([at(4, 0, 2)])
    expect(up.order!.posts.get(at(4, 0, 2))).toMatchObject({ foot: -4, auto: true, paid: 15 })
    expect(up.cost).toBe(down.cost)
    const before = g.economy.coins
    const undo = up.commitWithUndo(g)
    expect(undo).toBeTypeOf('function')
    expect(g.economy.coins).toBe(before - up.cost)
    expect(g.world.space.joints.size).toBe(6)
    expect(unsupported(g.world)).toBeNull()
    for (const copy of await checkpoint(g)) {
      expect(copy.world.space.posts).toEqual(g.world.space.posts)
      expect(copy.world.space.joints).toEqual(g.world.space.joints)
    }
    expect(undo?.()).toBe(true)
    expect(undo?.()).toBe(false)
    expect(g.world.space.levels.size + g.world.space.joints.size + g.world.space.posts.size).toBe(0)
    expect(g.economy.coins).toBe(before)
  },
)
test('ZR-3 缺钱、施工中变化、撤销后无残段，带货不得撤销', () => {
  const g = pit(7)
  g.runtime.creativeMode = false
  const first = route(g, 8)
  g.economy.coins = 1
  expect(first.commit(g)).toBe(false)
  g.economy.coins = 200
  build(g, [{ action: 'post', cell: at(4) }])
  expect(first.commit(g)).toBe(false)
  expect(getBuildingAt(g, 14, 20)).toBeNull()
  const next = route(g, 8, 'belt')
  expect(next.order?.posts.size).toBe(0)
  const undo = next.commitWithUndo(g)
  const b = buildingAt(g.world, at(4))
  if (b?.type !== 'belt') throw Error()
  b.item = { type: 'copper_ore', temp: 25, fromDir: 3, progress: 0.1, moved: false }
  expect(undo?.()).toBe(false)
})
test('ZR-3 高楼自动越顶，无柱脚的超宽建筑提示绕行', () => {
  const g = lab()
  g.world.space.enabled = true
  place(g, 3, 0, 0, 'solar')
  const order = route(g, 6, 'belt')
  expect(order.reason(g)).toBe('')
  expect(order.order?.ids.map(heightOf)).toEqual([0, 0, 0, 1, 0, 0, 0])
  expect(order.commit(g)).toBe(true)
  expect(buildingAt(g.world, at(3))?.type).toBe('solar')
  const wide = lab()
  wide.world.space.enabled = true
  for (let x = 1; x <= 5; x++) place(wide, x, 0, 0, 'solar')
  expect(route(wide, 6).reason(wide)).toContain('绕行')
})
test('ZR-3 跨 3 层至少 3 步，传送带逐步限坡', () => {
  for (const t of ['belt', 'insulated_belt'] as const) {
    const short = pit(1, 1, 3)
    expect(route(short, 2, t).reason(short)).toContain('延长 1 格')
    const g = pit(2, 1, 3)
    const plan = route(g, 3, t, 'auto', true)
    expect(plan.order?.ids.map(heightOf)).toEqual([3, 2, 1, 0])
    expect(plan.commit(g)).toBe(true)
  }
})
test('ZR-3 管道沿液底贴壁立管，普通带遇水受阻，隧道带拒绝陡坡', () => {
  const g = pit(4, 4)
  injectLiquid(g, at(1, 0, -4), { water: 100 }, 25, 12)
  const bed = route(g, 5, 'pipe', 'bed')
  expect(bed.reason(g)).toBe('')
  expect(bed.order?.ids.map(heightOf)).toEqual([0, -1, -2, -3, -4, -4, -4, -4, -3, -2, -1, 0])
  expect(route(g, 5, 'belt', 'bed').reason(g)).toContain('浸液')
  expect(route(g, 5, 'insulated_belt', 'bed').reason(g)).toContain('45°')
  expect(bed.commit(g)).toBe(true)
  const shallow = pit(4, 1)
  injectLiquid(shallow, at(1, 0, -1), { ch3oh: 100 }, 25, 12)
  const plan = route(shallow, 5, 'insulated_belt', 'bed')
  expect(plan.commit(shallow)).toBe(true)
})
