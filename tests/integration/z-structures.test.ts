import { expect, test } from 'vitest'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { createBuilding } from '@/buildings/factory'
import { editSpace, shell } from '@/world/space/edit'
import { DOWN, UP, adjacent, panelAt, solid } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { surfaces, section, visibleFaces } from '@/world/space/sections'
import { traceRegion, gasLink } from '@/world/space/links'
import { stepSimulation } from '@/simulation/step'
import { injectWater } from './z-helpers'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { checkpoint } from './experiment'
import { at, build, lab, settle } from './z-helpers'

test('Z-4 共用面只计一次钱，批量预览和撤销不回滚流水线', () => {
  const g = lab()
  g.runtime.creativeMode = false
  const s = g.world.space
  const plates = shell(at(), 3, 3, 4)
  expect(editSpace(g, plates)).toMatchObject({ ok: false })
  expect(s.panels.size).toBe(0)
  g.economy.coins = 300
  expect(editSpace(g, plates, true)).toMatchObject({ ok: true, cost: 132, count: 66 })
  expect(s.panels.size).toBe(0)
  const txn = build(g, plates)
  expect(s.panels.size).toBe(66)
  expect(g.economy.coins).toBe(168)
  expect(
    build(g, [{ action: 'panel', cell: at(1, 1, 4), dir: DOWN, material: 'iron', fitting: 'wall' }]),
  ).toMatchObject({ count: 0, cost: 0 })
  expect(panelAt(s, at(1, 1, 3), UP)).toBe(panelAt(s, at(1, 1, 4), DOWN))
  expect(txn.undo?.()).toBe(true)
  expect(s.panels.size).toBe(0)
  expect(g.economy.coins).toBe(300)
  expect(txn.undo?.()).toBe(false)
  const txn2 = build(g, plates)
  stepSimulation(g, 1 / 30)
  expect(txn2.undo?.()).toBe(false)
})

test('Z-4 连接支撑、洞穴、填充挤气、抬液和暂停撤销', async () => {
  const g = lab(),
    s = g.world.space
  expect(editSpace(g, shell(at(0, 0, 4), 1, 1, 1))).toMatchObject({ ok: false })
  build(g, shell(at(), 1, 1, 1))
  const upper = atLevel(g, 1)
  setBuildingAt(upper, 14, 20, createBuilding('pipe', 0))
  expect(editSpace(g, [{ action: 'remove', cell: at(), dir: UP }])).toMatchObject({ ok: false })
  expect(getBuildingAt(upper, 14, 20)).toBeTruthy()
  const pit = at(2, 1, -1)
  build(g, [{ action: 'dig', cell: pit }])
  expect(readAir(g, pit).amountSL).toBe(0)
  settle(g, 1)
  const before = readAir(g, pit).amountSL
  expect(before).toBeGreaterThan(0)
  const sky = at(2, 1, 0),
    outside = readAir(g, sky).amountSL
  build(g, [{ action: 'fill', cell: pit }])
  expect(readAir(g, sky).amountSL).toBeCloseTo(outside + before, 8)
  expect(solid(g.world, pit)).toBe(true)
  build(g, [{ action: 'dig', cell: pit }])
  injectWater(g, pit, 800, 25, 10)
  const fill = build(g, [{ action: 'fill', cell: pit }])
  expect(s.liquids.has(pit)).toBe(false)
  expect(s.liquids.get(sky)?.liters).toBe(800)
  expect(fill.undo?.()).toBe(true)
  expect(s.liquids.get(pit)?.liters).toBe(800)
  for (const restored of await checkpoint(upper)) {
    expect(restored.world.space.liquids.get(pit)).toMatchObject({
      liters: 800,
      layers: [{ temp: 25, fluids: { water: 800 } }],
    })
    expect(restored.world.space.panels.size).toBe(6)
  }
})

test('B4 隔板保留两侧原库存，开阀限流，拆板扩容，角点不相通', () => {
  const g = lab(),
    w = g.world,
    s = w.space
  build(g, shell(at(), 3, 3, 4))
  expect(traceRegion(w, at())).toMatchObject({ escape: null, capacity: 36000 })
  const partition = shell(at(), 3, 3, 2).filter((p) => p.dir === UP)
  build(g, partition)
  const low = at(1, 1, 1),
    high = adjacent(s, low, UP)
  expect(traceRegion(w, at()).capacity).toBe(18000)
  expect(traceRegion(w, high).capacity).toBe(18000)
  setAirStock(g, low, { co2: 2000 }, 25)
  settle(g, 1)
  expect(readAir(g, high).fractions.co2).toBeCloseTo(0.01)
  const co2 = () =>
    traceRegion(w, at()).cells.reduce((n, id) => {
      const air = readAir(g, id)
      return n + air.amountSL * (air.fractions.co2 ?? 0)
    }, 0)
  const left = co2()
  build(g, [{ action: 'panel', cell: low, dir: UP, fitting: 'valve', opening: 0.2, material: 'iron' }])
  expect(gasLink(w, low, UP)).toBeCloseTo(0.2)
  settle(g, 0.2)
  expect(readAir(g, high).fractions.co2).toBeGreaterThan(0.01)
  expect(readAir(g, high).fractions.co2).toBeLessThan(readAir(g, low).fractions.co2!)
  build(
    g,
    partition.map((p) => ({ cell: p.cell, dir: p.dir, action: 'remove' })),
  )
  settle(g, 1)
  expect(traceRegion(w, high).capacity).toBe(36000)
  expect(co2()).toBeCloseTo(left + 180, 6)
  build(g, shell(at(3, 3), 1, 1, 1))
  expect(traceRegion(w, at(3, 3)).capacity).toBe(1000)
})

test('Z-5B 室外有风时，封闭容器内不会凭空产生气流和压差', () => {
  const g = lab()
  const cells = [at(), at(1), at(2)]
  build(g, shell(cells[0]!, 3, 1, 1))
  for (const id of cells) setAirStock(g, id, { n2: 1000 }, 25)
  g.world.atmosphere.map.wind = { speed: 2, dir: 1 }
  settle(g, 0.4)
  for (const id of cells) {
    expect(readAir(g, id).amountSL).toBeCloseTo(1000, 8)
    expect(g.world.atmosphere.flows.get(id)?.dx ?? 0).toBe(0)
  }
  expect(g.world.atmosphere.flows.get(at(5))?.dx).toBeGreaterThan(0)
})

test('Z-5B 水封切断阀口，两侧独立保压，风不穿墙', () => {
  const g = lab(),
    w = g.world
  build(g, shell(at(), 2, 1, 1))
  build(g, [{ action: 'panel', cell: at(), dir: 1, material: 'iron', fitting: 'valve', height: 0.25 }])
  injectWater(g, at(), 500, 25, 5)
  injectWater(g, at(1), 500, 25, 5)
  setAirStock(g, at(), { co2: 500 }, 25)
  setAirStock(g, at(1), { n2: 500 }, 25)
  w.atmosphere.map.wind = { speed: 2, dir: 1 }
  expect(gasLink(w, at(), 1)).toBe(0)
  settle(g, 0.4)
  expect(readAir(g, at()).fractions).toEqual({ co2: 1 })
  expect(readAir(g, at(1)).fractions).toEqual({ n2: 1 })
})

test('Z-1 跨 8 格分区的板件，观察两侧和切层不改变计算次数或费用', () => {
  const g = lab(),
    s = g.world.space
  build(g, shell(at(), 3, 3, 4))
  expect(section(15, 20, 3)).not.toBe(section(16, 20, 3))
  expect(surfaces(s).faces).toHaveLength(66)
  expect(surfaces(s).sections.size).toBeGreaterThan(4)
  const id = at(2, 1, 3)
  const cover = panelAt(s, id, UP)!
  const count = (z: number) => visibleFaces(s, z, 16, 21, 16, 21).filter((e) => e.panel === cover).length
  expect(count(3)).toBe(1)
  expect(count(4)).toBe(1)
  const change = build(g, [{ action: 'remove', cell: at(2, 1, 4), dir: DOWN }])
  expect(count(3) + count(4)).toBe(0)
  expect(traceRegion(g.world, at()).escape).toEqual({ id, dir: UP })
  expect(change.undo?.()).toBe(true)
  expect(count(3)).toBe(1)
  expect(surfaces(s).faces).toHaveLength(66)
})

test('B4 侧室开口缓慢连通，十分钟闭合库存按组分恒定，密封不会被室外刷新', { timeout: 60000 }, () => {
  const g = lab(),
    w = g.world
  const a = at(1),
    b = at(2)
  build(g, [...shell(a, 1, 1, 1), ...shell(b, 1, 1, 1)])
  setAirStock(g, a, { n2: 1200, ar: 0.00001 }, 25)
  setAirStock(g, b, { o2: 560 }, 25)
  settle(g, 1)
  expect(readAir(g, b).amountSL).toBeCloseTo(560, 7)
  build(g, [{ action: 'remove', cell: a, dir: 1 }])
  expect(traceRegion(w, b).capacity).toBe(2000)
  settle(g, 0.2)
  expect(readAir(g, a).pressure).toBeGreaterThan(readAir(g, b).pressure)
  settle(g, 599.8)
  const a1 = readAir(g, a),
    b1 = readAir(g, b)
  expect(Math.abs(a1.pressure - b1.pressure)).toBeLessThan(0.001)
  for (const [key, n] of Object.entries({ n2: 1200, ar: 0.00001, o2: 560 })) {
    const total = [a1, b1].reduce((sum, air) => sum + (air.fractions[key] ?? 0) * air.amountSL, 0)
    expect(total).toBeCloseTo(n, 8)
  }
  expect(w.atmosphere.exported).toEqual({})
})

test('Z-5B 上下两室之间的淹没阀只泄水，封闭下室压缩，不会沿水柱串气', () => {
  const g = lab(),
    s = g.world.space,
    top = at(0, 0, 1)
  build(g, [
    ...shell(at(), 1, 1, 2),
    { action: 'panel', cell: top, dir: DOWN, material: 'iron', fitting: 'valve', opening: 0.2 },
  ])
  injectWater(g, top, 500, 25, 10)
  setAirStock(g, top, { n2: 500 }, 25)
  setAirStock(g, at(), { ar: 1000 }, 25)
  settle(g, 3)
  expect(s.liquids.get(at())?.liters).toBeGreaterThan(1)
  expect(s.liquids.get(top)?.liters).toBeGreaterThan(300)
  expect(readAir(g, at()).amountSL).toBeCloseTo(1000, 6)
  expect(readAir(g, top).amountSL).toBeCloseTo(500, 6)
  expect(readAir(g, at()).pressure).toBeGreaterThan(readAir(g, top).pressure)
  expect(readAir(g, top).fractions).toEqual({ n2: 1 })
  expect(readAir(g, at()).fractions).toEqual({ ar: 1 })
  build(g, [{ action: 'remove', cell: top, dir: DOWN }])
  settle(g, 15)
  expect(s.liquids.get(at())?.liters).toBeCloseTo(500)
  expect(readAir(g, top).fractions.ar).toBeGreaterThan(0.1)
})
