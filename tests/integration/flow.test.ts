import { LiquidMotion, intensity } from '@/rendering/liquidMotion'
import { columnAt } from '@/world/space/surface'
import { LIQUID_KEYS } from '@/data/fluids'
import { drySite } from '../../scripts/metric-sites'
import { test, expect } from 'vitest'
import { build, at, lab } from './z-helpers'
import { checkpoint } from './experiment'
import { addLiquid } from '@/simulation/space/matter'
import { stepLiquids } from '@/simulation/space/liquid'
import { cellId, liquidAt } from '@/world/space/geometry'
import { river } from '../../scripts/watershed-sites'
import { restoreJson } from '@/persistence/json/restore'
import { serializeGame } from '@/persistence/json/serialize'

const dt = 1 / 30
function basin(ids: number[], channels = true, metric = false) {
  const g = metric ? drySite() : lab(),
    w = g.world
  delete w.space.liters
  w.ores = {}
  w.obstacles = {}
  w.hubTiles.clear()
  if (!channels) delete w.space.hydrology
  if (channels)
    w.space.hydrology = {
      version: 1,
      origin: 'new',
      beds: new Map(),
      boundaries: [],
      channel: new Set(),
      initial: {},
      initialHeat: 0,
    }
  build(
    g,
    ids.map((cell) => ({ action: 'dig', cell })),
  )
  return g
}
const src = at(0, 0, -1),
  dst = at(1, 0, -1)
const paths = [
  [true, true],
  [true, false],
  [false, true],
  [false, false],
] as const
test.each(paths)(
  'A5 FLOW-1 落差不节流，淹没减流，液体按自身黏度流动，河道优化 %s 米制 %s',
  (channels, metric) => {
    function release(depth: number, key: string, tail = 0) {
      const ids = Array.from({ length: depth }, (_, i) => at(1, 0, -1 - i))
      const g = basin([src, ...ids], channels, metric),
        s = g.world.space
      const temp = key === 'molten_iron' ? 1650 : 25
      const supply = metric ? 337.5 : 540
      addLiquid(s, src, { [key]: supply }, temp)
      if (tail) addLiquid(s, dst, { [key]: tail }, temp)
      stepLiquids(g, dt)
      const moved = supply - liquidAt(s, src)
      expect(ids.reduce((sum, id) => sum + liquidAt(s, id), 0)).toBeCloseTo(moved + tail, 7)
      return moved / dt
    }
    for (const key of ['water', 'hexadecane', 'ch3oh', 'molten_iron']) {
      const rate = release(1, key)
      expect(rate).toBeGreaterThan(0)
      for (const depth of [2, 4, 8]) expect(release(depth, key)).toBeCloseTo(rate, 5)
      expect(release(1, key, metric ? 300 : 480)).toBeLessThan(rate)
    }
    expect(release(1, 'water')).toBeGreaterThan(release(1, 'hexadecane'))
  },
)
test.each(paths)(
  'A5 FLOW-2 平地波前推进，水位反转后保持惯性，随后衰减，河道优化 %s 米制 %s',
  (channels, metric) => {
    const ids = Array.from({ length: 11 }, (_, x) => at(x, 0, -1))
    const g = basin(ids, channels, metric),
      s = g.world.space
    const liters = metric ? 2250 : 3600
    addLiquid(s, src, { water: liters }, 25)
    let coast = false
    for (let i = 0; i < 300; i++) {
      const a = liquidAt(s, src),
        b = liquidAt(s, dst)
      stepLiquids(g, dt)
      if (a < b && liquidAt(s, src) < a - 0.01) coast = true
      if (i === 0 && metric) {
        const c = s.currents.get(src)!
        expect(c.speeds?.[1]).toBeCloseTo(c.faces![1]! / 1500, 7)
      }
      if (i === 59) expect(liquidAt(s, ids[10]!)).toBeGreaterThan(metric ? 62.5 : 100)
    }
    expect(coast).toBe(true)
    for (const id of ids) expect(liquidAt(s, id)).toBeCloseTo(liters / 11, 0)
    expect(ids.reduce((n, id) => n + liquidAt(s, id), 0)).toBeCloseTo(liters, 5)
  },
)
test('FLOW-2 河道惯性随 JSON 和 PF 存档恢复，旧河源升级，停用和自定义限流不变', async () => {
  const g = river(),
    s = g.world.space
  stepLiquids(g, dt)
  expect(s.momentum!.size).toBeGreaterThan(0)
  for (const copy of await checkpoint(g)) expect(copy.world.space.momentum).toEqual(s.momentum)
  const b = s.hydrology!.boundaries.find((x) => x.kind === 'headwater')!
  for (const limit of [0, 14, 200]) {
    b.limit = limit
    const w = restoreJson(JSON.stringify(serializeGame(g))).world
    expect(w.space.hydrology!.boundaries.find((x) => x.kind === 'headwater')!.limit).toBe(
      limit === 14 ? 400 : limit,
    )
  }
})
test('FLOW-3 窄口、回水、黏性降低补给量，液位达标停供，实际输入逐物质计量', () => {
  function supply(width: number, volume: number, key: string) {
    const ids = Array.from({ length: width }, (_, i) => cellId(15 + i, 0, -1))
    const g = basin(ids),
      s = g.world.space
    s.hydrology!.boundaries.push({
      kind: 'headwater',
      xy: cellId(15, 0, 0),
      limit: 1440,
      level: 0,
      temp: 25,
      fractions: { [key]: 1 },
      stock: {},
      total: 0,
      heat: 0,
    })
    for (const id of ids) {
      g.world.media.delete(id)
      addLiquid(s, id, { [key]: volume }, 25)
    }
    stepLiquids(g, dt)
    expect(s.materials.in[key] ?? 0).toBeCloseTo(s.ledger.lakeIn, 7)
    return s.ledger.lakeIn / dt
  }
  const rate = supply(5, 1800, 'water')
  expect(rate).toBeGreaterThan(200)
  expect(rate).toBeLessThan(1440)
  expect(supply(3, 1800, 'water')).toBeCloseTo(rate * 0.6, 5)
  expect(supply(5, 2700, 'water')).toBeLessThan(rate)
  expect(supply(5, 3600, 'water')).toBe(0)
  expect(supply(5, 1800, 'hexadecane')).toBeLessThan(rate)
})

test.each(LIQUID_KEYS)('FLOW 通用输运 %s 在相变前可从河源流入并越过深坎，按实际库存守恒', (key) => {
  const deep = at(1, 0, -2)
  const g = basin([src, dst, deep]),
    s = g.world.space
  const b = {
    kind: 'headwater' as const,
    xy: at(),
    limit: 1440,
    level: 0,
    temp: 25,
    fractions: { [key]: 1 },
    stock: {},
    total: 0,
    heat: 0,
  }
  s.hydrology!.boundaries.push(b)
  g.world.media.clear()
  addLiquid(s, src, { [key]: 540 }, 25)
  for (let i = 0; i < 12; i++) stepLiquids(g, dt)
  expect(b.total).toBeGreaterThan(0)
  expect(liquidAt(s, deep)).toBeGreaterThan(0)
  const stock = [...s.liquids.values()]
    .flatMap((c) => c.layers)
    .reduce((sum, l) => sum + (l.fluids[key] ?? 0), 0)
  expect(stock).toBeCloseTo(540 + b.total, 6)
})

test.each(paths)(
  'FLOW-4 相向汇流保留双侧读数，子步平均与实际净增量一致，河道优化 %s · 米制 %s',
  (channels, metric) => {
    const end = at(2, 0, -1)
    const g = basin([src, dst, end], channels, metric)
    const w = g.world,
      s = w.space
    for (const id of [src, end]) addLiquid(s, id, { water: 540 }, 25)
    stepLiquids(g, 3 * dt)
    const flow = s.currents.get(dst)!
    const actual = liquidAt(s, dst) / (3 * dt)
    expect(s.flows.get(dst)).toBeCloseTo(actual, 6)
    expect(flow.faces?.[1]).toBeCloseTo(actual / 2, 6)
    expect(flow.faces?.[3]).toBeCloseTo(actual / 2, 6)
    expect(flow.inlets).toBe(10)
    if (metric) {
      expect(flow.speeds?.[1]).toBeGreaterThan(0)
      expect(flow.speeds?.[1]).toBeCloseTo(flow.speeds![3]!, 7)
    }
    const m = new LiquidMotion()
    m.begin(w, dt)
    const frame = m.sample(w, at(1), columnAt(w, 15, 20))!
    expect(frame.collision).toBeGreaterThan(0.2)
    expect(frame.vx).toBeCloseTo(0, 6)
    expect(frame.vy).toBeCloseTo(0, 6)
  },
)

test.each(LIQUID_KEYS)('FLOW-4 %s 真实落差形成入流侧瀑布，平底不产生瀑布', (key) => {
  for (const metric of [false, true])
    for (const deep of [false, true]) {
      const ids = deep ? [src, dst, at(1, 0, -2), at(1, 0, -3)] : [src, dst]
      const g = basin(ids, true, metric),
        w = g.world,
        s = w.space
      w.media.clear()
      addLiquid(s, src, { [key]: 540 }, 25)
      stepLiquids(g, dt)
      const motion = new LiquidMotion()
      const c = columnAt(w, 15, 20)
      motion.begin(w, dt)
      const frame = motion.sample(w, at(1), c)!
      expect(frame.streams[3]!.fall > 0).toBe(deep)
      for (const side of [0, 1, 2]) expect(frame.streams[side]!.fall).toBe(0)
      if (!deep) expect(frame.vx).toBeGreaterThan(0)
      expect(ids.reduce((sum, id) => sum + liquidAt(s, id), 0)).toBeCloseTo(540, 7)
    }
})

test.each([false, true])('FLOW-4 同向穿流、缓流、急流、转向、暂停和静水衰减 · 米制 %s', (metric) => {
  const g = basin([src, dst, at(2, 0, -1)], true, metric),
    w = g.world,
    s = w.space
  addLiquid(s, dst, { water: 1800 }, 25)
  const c = columnAt(w, 15, 20)
  const motion = new LiquidMotion()
  function sample(elapsed = dt) {
    motion.begin(w, elapsed)
    return motion.sample(w, at(1), c)
  }
  expect(sample()).toBeUndefined()
  function drift(rate: number) {
    const speed = rate / (1000 * 1.5 * 0.8)
    s.currents.set(dst, {
      dir: 1,
      rate,
      faces: [0, -rate, 0, rate, 0, 0],
      speeds: metric ? [0, -speed, 0, speed, 0, 0] : undefined,
    })
    for (let i = 0; i < 24; i++) sample()
    const old = sample()!.driftX
    const frame = sample()!
    expect(frame.streams[3]!.rebound).toBe(0)
    expect(frame.collision).toBe(0)
    return { shift: (frame.driftX - old + 1) % 1, power: intensity(frame.vx) }
  }
  const calm = drift(12),
    rapid = drift(1200)
  expect(calm.shift).toBeGreaterThan(0)
  expect(rapid.shift).toBeGreaterThan(calm.shift)
  expect(rapid.power).toBeGreaterThan(calm.power)
  const frozen = structuredClone(sample()!)
  s.currents.set(dst, { dir: 3, rate: 1200, faces: [0, 1200, 0, -1200, 0, 0] })
  expect(sample(0)).toEqual({ ...frozen, frame: frozen.frame + 1 })
  expect(sample()!.vx).toBeGreaterThan(0)
  for (let i = 0; i < 30; i++) sample()
  expect(sample()!.vx).toBeLessThan(0)
  s.currents.clear()
  for (let i = 0; i < 50; i++) sample()
  expect(sample()!.vx).toBeCloseTo(0, 5)
})

test.each([false, true])('FLOW-4 撞墙回卷局限在来流对面的封闭边，不产生穿墙流量 · 米制 %s', (metric) => {
  const end = at(2, 0, -1)
  const g = basin([src, dst, end], true, metric),
    w = g.world,
    s = w.space
  build(g, [{ action: 'panel', cell: dst, dir: 1, material: 'iron', fitting: 'wall' }])
  addLiquid(s, src, { water: 1200 }, 25)
  stepLiquids(g, dt)
  const m = new LiquidMotion()
  m.begin(w, dt)
  const state = m.sample(w, at(1), columnAt(w, 15, 20))!
  expect(state.streams[3]!.rebound).toBeGreaterThan(0)
  expect(state.streams[1]!.rebound).toBe(0)
  expect(s.currents.get(dst)?.faces?.[1]).toBe(0)
  expect(liquidAt(s, end)).toBe(0)
})
