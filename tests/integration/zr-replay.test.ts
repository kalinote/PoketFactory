import { expect, test } from 'vitest'
import { stepSimulation } from '@/simulation/step'
import { RoutePlan } from '@/world/plan'
import { heightOf, siteOf } from '@/world/space/geometry'
import { unsupported } from '@/world/space/support'
import { at, build, lab } from './z-helpers'
import { checkpoint } from './experiment'

test('ZR-7 四十三格长线回放，施工前后的两种存档可接续模拟', async () => {
  const g = lab()
  g.world.ores = {}
  g.world.obstacles = {}
  g.world.hubTiles.clear()
  build(
    g,
    Array.from({ length: 41 }, (_, i) =>
      [-1, -2, -3].map((z) => ({ action: 'dig' as const, cell: at(i - 11, 0, z) })),
    ).flat(),
  )
  build(
    g,
    [0, 1, 2].map((z) => ({ action: 'fill', cell: at(30, 0, z) })),
  )
  g.runtime.creativeMode = false
  g.economy.coins = 1000
  const long = (world = g, reverse = false) => {
    const a = siteOf(at(-12)),
      b = siteOf(at(30))
    const plan = new RoutePlan(world, 'pipe')
    plan.add(reverse ? b : a, reverse ? a : b)
    return plan
  }
  const plan = long()
  expect(plan.reason(g)).toBe('')
  const order = plan.order!
  expect(order.ids).toHaveLength(43)
  expect(order.posts.size).toBe(6)
  expect(order.ids.map(heightOf).at(-1)).toBe(3)
  const back = await checkpoint(g)
  for (const copy of back) {
    const replay = long(copy, true)
    expect(replay.cost).toBe(plan.cost)
    expect(replay.order?.ids.slice().reverse()).toEqual(order.ids)
    expect(replay.order?.posts).toEqual(order.posts)
  }
  const bench = (fn: () => void) => {
    if (process.env.Z_METRICS !== '1') return
    for (let i = 0; i < 12; i++) fn()
    const laps = Array.from({ length: 60 }, () => {
      const begin = performance.now()
      fn()
      return performance.now() - begin
    }).sort((a, b) => a - b)
    return { medianMs: +laps[30]!.toFixed(3), p95Ms: +laps[56]!.toFixed(3) }
  }
  const dragBefore = bench(() => long().reason(g))
  const frameBefore = bench(() => stepSimulation(g, 1 / 30))
  const undo = plan.commitWithUndo(g)
  expect(undo).toBeTypeOf('function')
  const dragAfter = bench(() => long().reason(g))
  const frameAfter = bench(() => stepSimulation(g, 1 / 30))
  if (process.env.Z_METRICS === '1') console.log({ dragBefore, dragAfter, frameBefore, frameAfter })
  const renewed = long()
  expect(renewed.reason(g)).toBe('')
  expect(renewed.cost).toBe(0)
  for (const copy of await checkpoint(g)) {
    expect(copy.economy.coins).toBe(g.economy.coins)
    expect(copy.world.space.posts).toEqual(g.world.space.posts)
    expect(copy.world.space.joints).toEqual(g.world.space.joints)
    stepSimulation(copy, 1 / 30)
    expect(unsupported(copy.world)).toBeNull()
  }
  expect(undo?.()).toBe(true)
  expect(g.economy.coins).toBe(1000)
  expect(g.world.space.joints.size + g.world.space.posts.size).toBe(0)
})
