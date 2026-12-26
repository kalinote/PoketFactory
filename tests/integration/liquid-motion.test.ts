import { drySite } from '../../scripts/metric-sites'
import { test, expect } from 'vitest'
import { LiquidMotion, pulseOpacity } from '@/rendering/liquidMotion'
import { stepLiquids } from '@/simulation/space/liquid'
import { addLiquid } from '@/simulation/space/matter'
import { columnAt } from '@/world/space/surface'
import { at, build, lab, place, sumWater } from './z-helpers'

test.each([false, true])('六路同时灌入接近满水的池子，表面短暂分层不闪出落水圈 · 米制 %s', (metric) => {
  const capacity = metric ? 2250 : 3600
  const g = metric ? drySite() : lab(),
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
    for (const z of [-1, -2]) addLiquid(s, at(x, y, z), { water: z === -1 ? capacity - 50 : capacity }, 20)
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
  expect(sumWater(g)).toBeCloseTo(48 * (2 * capacity - 50) + 6 * 200 * 2, 4)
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

test.each([0, 1, 2, 3] as const)('浅水从实际来水边 %i 铺入，暂停、反向和停流不重播', (side) => {
  const g = lab(),
    w = g.world,
    s = w.space
  const x = [0, 1, 0, -1][side]!,
    y = [-1, 0, 1, 0][side]!
  const source = at(x, y, -1),
    floor = at(0, 0, -1)
  build(
    g,
    [source, floor].map((cell) => ({ action: 'dig', cell })),
  )
  addLiquid(s, source, { water: 10 }, 20)
  stepLiquids(g, 1 / 30)
  const motion = new LiquidMotion()
  const sample = (dt = 1 / 60) => {
    motion.begin(w, dt)
    return motion.sample(w, at(), columnAt(w, 14, 20, 0))!
  }
  const first = { ...sample() }
  expect(first.inlets).toBe(1 << side)
  expect(first.reach).toBeGreaterThan(0)
  expect(first.reach).toBeLessThan(0.5)
  expect(sample(0).reach).toBe(first.reach)
  s.currents.set(floor, { dir: side, rate: 50, inlets: 1 << ((side + 2) % 4) })
  expect(sample().inlets).toBe(first.inlets)
  s.currents.clear()
  for (let i = 0; i < 18; i++) sample()
  expect(sample().reach).toBe(1)
})

test('东、南两股液体同时进入一格，保留两条入流边', () => {
  const g = lab(),
    w = g.world,
    s = w.space
  const sources = [at(1, 0, -1), at(0, 1, -1)]
  build(
    g,
    [...sources, at(0, 0, -1)].map((cell) => ({ action: 'dig', cell })),
  )
  for (const id of sources) addLiquid(s, id, { water: 10 }, 20)
  stepLiquids(g, 1 / 30)
  const motion = new LiquidMotion()
  motion.begin(w, 1 / 60)
  const state = motion.sample(w, at(), columnAt(w, 14, 20, 0))!
  expect(state.inlets).toBe(0b0110)
  expect(state.reach).toBeLessThan(1)
})

test('岸边排液口从高处注入，按出口朝向从池壁铺开', () => {
  const g = lab()
  const w = g.world
  const floor = at(0, 0, -2)
  build(
    g,
    [floor, at(0, 0, -1)].map((cell) => ({ action: 'dig', cell })),
  )
  const outlet = place(g, 1, 0, 0, 'steam_trap', 3)
  if (outlet.type !== 'steam_trap') throw Error()
  outlet.draining = true
  addLiquid(w.space, floor, { water: 1 }, 20)
  const motion = new LiquidMotion()
  motion.begin(w, 1 / 60)
  const state = motion.sample(w, at(), columnAt(w, 14, 20, 0))!
  expect(state.inlets).toBe(0b0010)
  expect(state.reach).toBeLessThan(1)
})
