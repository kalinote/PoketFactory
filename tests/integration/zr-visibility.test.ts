import { expect, test } from 'vitest'
import { addLiquid } from '@/simulation/space/matter'
import { atLevel } from '@/world/space/levels'
import { columnAt, deviceOpacity } from '@/world/space/surface'
import { at, build, place } from './z-helpers'
import { pit, route } from './zr-helpers'

test('上方岩层遮住管道，切到管道所在层后可以直接看见', () => {
  const g = pit(0)
  build(g, [{ action: 'dig', cell: at(0, 0, -2) }])
  place(g, 0, 0, -2, 'pipe')
  for (const z of [0, -1, -2]) {
    const w = atLevel(g, z).world
    const c = columnAt(w, 14, 20)
    expect(c.device).toBe(z === -2 ? at(0, 0, -2) : -1)
    expect(deviceOpacity(w, c)).toBe(z === -2 ? 1 : 0)
  }
})

test('液面越高，水下线路越淡，空坑和浅水仍显示管身', () => {
  const g = pit(1, 2)
  const w = g.world
  place(g, 1, 0, -2, 'hp_pipe')
  const opacity = () => deviceOpacity(w, columnAt(w, 15, 20))
  const dry = opacity()
  addLiquid(w.space, at(1, 0, -2), { water: 500 }, 20)
  const shallow = opacity()
  addLiquid(w.space, at(1, 0, -2), { water: 500 }, 20)
  addLiquid(w.space, at(1, 0, -1), { water: 1000 }, 20)
  const deep = opacity()
  expect(dry).toBeLessThan(1)
  expect(shallow).toBeLessThan(dry)
  expect(deep).toBeLessThan(shallow)
  expect(deep).toBeGreaterThan(0)
})

test('同高度的跨沟管道只受上方液体遮挡，沟底深度不改变显示效果', () => {
  const g = pit(5, 1)
  build(g, [{ action: 'dig', cell: at(3, 0, -2) }])
  expect(route(g, 6, 'pipe', 'bed').commit(g)).toBe(true)
  const w = g.world
  for (const id of [at(2, 0, -1), at(3, 0, -2), at(3, 0, -1)]) addLiquid(w.space, id, { water: 1000 }, 20)
  const bank = columnAt(w, 16, 20)
  const gap = columnAt(w, 17, 20)
  expect(gap.depth).toBeGreaterThan(bank.depth)
  expect(gap.device).toBe(at(3, 0, -1))
  expect(deviceOpacity(w, gap)).toBeCloseTo(deviceOpacity(w, bank))
})
