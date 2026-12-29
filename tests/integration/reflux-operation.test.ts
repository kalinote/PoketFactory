import { expect, test } from 'vitest'
import { column, observe, tick, C, T, H, P, D, L, panel } from '../../scripts/column'
import { metricSite } from '../../scripts/metric-sites'
import { at, build } from '../../scripts/z-labs'
import { addLiquid } from '@/simulation/space/matter'
import { setAirStock } from '@/simulation/environment/air'
import { spatialBalance } from '@/simulation/fluid/balance'
import { results, sum } from '@/simulation/space/process'
import { atLevel } from '@/world/space/levels'
import { shell } from '@/world/space/edit'
import { liquidAt, panelAt, DOWN } from '@/world/space/geometry'
import { checkpoint } from './experiment'

test('P4-C 全回流、堵口、失冷与恢复', { timeout: 240000 }, async () => {
  const g = column(0.012, 0, 'ch3oh', 'water', 2500, metricSite()),
    s = g.world.space
  const product = () => panelAt(s, C, 1)!
  const back = () => panelAt(s, C, 3)!
  product().opening = 0
  const m = observe(g)
  const run = (seconds: number, cool = true) => {
    const before = sum(m.collected) + sum(m.returned) + sum(m.bottoms)
    for (let i = 0; i < seconds * 30; i++) tick(g, 1 / 30, cool)
    return (sum(m.collected) + sum(m.returned) + sum(m.bottoms) - before) / seconds
  }
  run(100)
  expect(sum(m.returned)).toBeGreaterThan(0)
  expect(m.first).toBeUndefined()
  expect(sum(m.collected)).toBe(0)
  const [copy] = await checkpoint(g)
  expect(copy.world.space.process).toEqual(m)
  back().opening = 0
  product().opening = 0.08
  build(g, [panel(P, DOWN, 'wall')])
  run(12)
  expect(sum(m.collected)).toBe(0)
  expect(liquidAt(s, D)).toBe(0)
  expect(liquidAt(s, C)).toBeGreaterThan(0)
  build(g, [{ action: 'remove', cell: P, dir: DOWN }])
  run(25)
  expect(m.first).toBeGreaterThan(112)
  const baseline = run(20)
  run(100, false)
  const warm = run(30, false)
  run(20)
  const restored = run(30)
  if (process.env.Z_METRICS) console.log('P4-C', baseline, warm, restored)
  expect(warm).toBeLessThan(0.8 * baseline)
  expect(restored).toBeGreaterThan(warm)
})

test('P4-E 300 s 连续进料，改阀、切层、重载，检查每段余额', { timeout: 240000 }, async () => {
  let g = column(0.012, 0, 'ch3oh', 'water', 2500, metricSite())
  const f = at(-1, 0, 2)
  build(g, [...shell(f, 1, 1, 1, 'insulated'), panel(f, 1, 'spill', 0.001), panel(L, 0, 'wall')])
  addLiquid(g.world.space, f, { water: 40, ch3oh: 25 }, 62)
  setAirStock(g, f, { n2: 4200 }, 62)
  for (let i = 0; i < 600; i++) tick(g)
  const initial = observe(g, 80)
  expect(initial.cells).not.toContain(f)
  expect(initial.cells).not.toContain(L)
  for (let i = 0; i < 9000; i++) {
    if (i === 3000) build(g, [panel(C, 3, 'spill', 0.006)])
    if (i === 4500) {
      const [json, pf] = await checkpoint(g)
      for (const copy of [json, pf]) {
        expect(copy.world.space.process).toEqual(g.world.space.process)
        tick(copy)
      }
      expect(pf.world.space.process).toEqual(json.world.space.process)
      g = pf
    } else tick(g)
    if (i === 6000) expect(atLevel(g, 1).world.space.process).toBe(g.world.space.process)
    if (i % 900 === 899) {
      const m = g.world.space.process!,
        end = spatialBalance(g, m.cells).moles
      for (const k of ['h2o', 'ch3oh', 'n2']) {
        const error =
          (end[k] ?? 0) -
          (m.initial[k] ?? 0) -
          (m.feed[k] ?? 0) +
          (m.collected[k] ?? 0) +
          (m.bottoms[k] ?? 0) +
          (m.exhaust[k] ?? 0)
        expect(Math.abs(error)).toBeLessThan(0.0001)
      }
      expect(sum(m.feed)).toBeGreaterThan(0)
    }
  }
  const m = g.world.space.process!
  if (process.env.Z_METRICS) console.log('P4-E', JSON.stringify(m))
  expect(m.first).toBe(initial.first)
  expect(results(m, 'ch3oh').out).toBeGreaterThan(80)
  expect(sum(m.bottoms)).toBeGreaterThan(0)
  expect(sum(m.returned)).toBeGreaterThan(0)
  expect(m.cells).toEqual(expect.arrayContaining([C, H, T]))
})
