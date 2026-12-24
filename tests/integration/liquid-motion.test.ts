import { test, expect } from 'vitest'
import { LiquidMotion, pulseOpacity } from '@/rendering/liquidMotion'
import { stepLiquids } from '@/simulation/space/liquid'
import { addLiquid } from '@/simulation/space/matter'
import { columnAt } from '@/world/space/surface'
import { at, build, lab, sumWater } from './z-helpers'

test('六路同时灌入接近满水的池子，表面短暂分层不闪出落水圈', () => {
  const g = lab(),
    w = g.world,
    s = w.space
  delete s.liters
  w.ores = {}
  w.obstacles = {}
  w.hubTiles.clear()
  const cells = Array.from({ length: 48 }, (_, i) => [i % 8, Math.floor(i / 8)] as const)
  build(
    g,
    cells.flatMap(([x, y]) => [-1, -2].map((z) => ({ action: 'dig' as const, cell: at(x, y, z) }))),
  )
  for (const [x, y] of cells)
    for (const z of [-1, -2]) addLiquid(s, at(x, y, z), { water: z === -1 ? 3550 : 3600 }, 20)
  const motion = new LiquidMotion()
  let detached = 0,
    visibleFlows = 0,
    splashes = 0
  for (let i = 0; i < 60; i++) {
    for (let j = 0; j < 3; j++)
      for (const id of [at(7, 3 + j, 0), at(5 + j, 5, 0)]) addLiquid(s, id, { water: 200 / 30 }, 20)
    stepLiquids(g, 1 / 30)
    motion.begin(w, 1 / 30)
    for (const [x, y] of cells) {
      const c = columnAt(w, 14 + x, 20 + y, 0)
      const state = motion.sample(w, at(x, y), c)
      if (c.drop !== undefined) detached++
      if (state && state.strength > 0.5) visibleFlows++
      if (state && state.splash > 0.18) splashes++
    }
  }
  expect(detached).toBeGreaterThan(0)
  expect(visibleFlows).toBeGreaterThan(0)
  expect(splashes).toBe(0)
  expect(sumWater(g)).toBeCloseTo(48 * 7150 + 6 * 200 * 2, 4)
})

test('持续落水和稳定水流可见，短暂反向不会使箭头掉头，暂停冻结，切层清理', () => {
  const w = lab().world,
    s = w.space,
    motion = new LiquidMotion()
  const id = at(),
    upper = at(0, 0, 1)
  addLiquid(s, id, { water: 500 }, 20)
  addLiquid(s, upper, { water: 10 }, 20)
  const c = columnAt(w, 14, 20, 1)
  expect(c.drop).toBe(upper)
  const sample = (dt = 1 / 30) => {
    motion.begin(w, dt)
    return motion.sample(w, id, c)!
  }
  s.currents.set(id, { dir: 1, rate: 200 })
  for (let i = 0; i < 30; i++) sample()
  const before = { ...sample() }
  expect(before.splash).toBeGreaterThan(0.9)
  expect(before.strength).toBeGreaterThan(0.9)
  s.currents.set(id, { dir: 3, rate: 200 })
  const time = motion.time
  expect(sample(0)).toMatchObject({ dir: before.dir, strength: before.strength, splash: before.splash })
  expect(motion.time).toBe(time)
  expect(sample().dir).toBe(1)
  for (let i = 0; i < 30; i++) sample()
  expect(sample().dir).toBe(3)
  w.level++
  expect(sample(0).strength).toBe(0)
  expect([0, 0.5, 1].map(pulseOpacity)).toEqual([0, 1, 0])
})
