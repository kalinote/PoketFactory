import { expect, test } from 'vitest'
import { injectLiquid } from '@/simulation/space/liquid'
import { placeAt, demolishAt } from '@/world/placement'
import { editSpace } from '@/world/space/edit'
import { targetsInBox, demolishTargets, filterTargets } from '@/world/selection'
import { postPrice } from '@/world/space/lines'
import { at, build, lab, place } from './z-helpers'
import { checkpoint } from './experiment'

test('ZR-2 支架落地穿液，柱头共格，挖掘回填与拆柱校验，双格式存档', async () => {
  const g = lab(),
    s = g.world.space
  g.runtime.creativeMode = false
  g.economy.coins = 500
  const fluids = ['water', 'ch3oh']
  for (let x = 0; x < 3; x++) {
    build(
      g,
      [-1, -2, -3].map((z) => ({ action: 'dig', cell: at(x, 0, z) })),
    )
    const id = at(x, 0, -3)
    if (x < 2) expect(injectLiquid(g, id, { [fluids[x]!]: 300 }, 25, 12)).toBeCloseTo(300)
    const before = s.liquids.get(id)
    const order = build(g, [{ action: 'post', cell: at(x) }])
    expect(order.cost).toBe(postPrice(3))
    expect(s.posts.get(at(x))?.foot).toBe(-3)
    expect(s.liquids.get(id)).toBe(before)
    expect(editSpace(g, [{ action: 'dig', cell: at(x, 0, -4) }]).ok).toBe(false)
    expect(editSpace(g, [{ action: 'fill', cell: at(x, 0, -2) }]).ok).toBe(false)
  }
  expect(placeAt(g, 14, 20, 'solar', 0)).toBe(false)
  place(g, 0, 0, 0, 'pipe')
  expect(editSpace(g, [{ action: 'unpost', cell: at() }]).ok).toBe(false)
  for (const copy of await checkpoint(g)) {
    expect(copy.world.space.posts).toEqual(s.posts)
    expect(copy.world.space.liquids.size).toBe(2)
  }
  const all = targetsInBox(g, { x1: 14, y1: 20, x2: 16, y2: 20 })
  expect(demolishTargets(g, filterTargets(all, new Set(['building'])))).toBeNull()
  expect(demolishTargets(g, all)?.count).toBe(4)
  expect(g.economy.coins).toBe(491)
  expect(s.posts.size).toBe(0)
})
test('ZR-2 岸边悬挑与端件，不能无限借力；中断支撑需补架', () => {
  const g = lab()
  build(
    g,
    Array.from({ length: 7 }, (_, i) => ({ action: 'dig', cell: at(i + 1, 0, -1) })),
  )
  for (let x = 0; x <= 3; x++) place(g, x, 0, 0, 'pipe')
  expect(placeAt(g, 18, 20, 'steam_trap', 1)).toBe(true)
  expect(demolishAt(g, 15, 20)).toBe(false)
  expect(demolishAt(g, 18, 20)).toBe(true)
  place(g, 4, 0, 0, 'pipe')
  expect(placeAt(g, 19, 20, 'pipe', 0)).toBe(false)
  build(g, [{ action: 'post', cell: at(4) }])
  place(g, 5, 0, 0, 'pipe')
  place(g, 6, 0, 0, 'vent', 1)
  expect(demolishAt(g, 15, 20)).toBe(true)
})
