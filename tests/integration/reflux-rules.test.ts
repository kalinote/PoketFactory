import { test, expect } from 'vitest'
import { column, H, C, T, V, D, panel, observe } from '../../scripts/column'
import { build } from '../../scripts/z-labs'
import { metricSite } from '../../scripts/metric-sites'
import { addLiquid } from '@/simulation/space/matter'
import { stepLiquids } from '@/simulation/space/liquid'
import { setAirStock } from '@/simulation/environment/air'
import { crossing, results, startProcess, sum } from '@/simulation/space/process'
import { gasLink } from '@/world/space/links'
import { UP, DOWN, faceKey, panelAt, liquidAt, cellVolume } from '@/world/space/geometry'
import { molesPerUnit } from '@/simulation/fluid/balance'
import { checkpoint } from './experiment'
import { editSpace } from '@/world/space/edit'

test('升气管口以下保液通气，浸没后截断干气，超出堰高才溢流', () => {
  const g = column(),
    s = g.world.space
  build(g, [panel(V, UP, 'riser', 1, 0.1)])
  setAirStock(g, C, { n2: 3000 }, 28)
  addLiquid(s, C, { water: 224 }, 25)
  panelAt(s, C, 1)!.opening = 0
  expect(gasLink(g.world, C, DOWN)).toBeGreaterThan(0)
  stepLiquids(g, 1 / 30)
  expect(liquidAt(s, C)).toBeCloseTo(224)
  addLiquid(s, C, { water: 2 }, 25)
  expect(gasLink(g.world, V, UP)).toBe(0)
  stepLiquids(g, 1 / 30)
  expect(liquidAt(s, C)).toBeCloseTo(225)
  expect(editSpace(g, [panel(C, UP, 'spill')]).ok).toBe(false)
  expect(editSpace(g, [panel(C, 1, 'riser')]).ok).toBe(false)
})
test('满罐、逆压和两路共用薄液层，不穿墙、不复制或透支', () => {
  const g = column(0.5),
    s = g.world.space
  panelAt(s, C, DOWN)!.opening = 0
  const m = observe(g)
  addLiquid(s, C, { ch3oh: 0.01 }, 28)
  addLiquid(s, D, { water: cellVolume(g.world, D) }, 25)
  setAirStock(g, T, { n2: 5000 }, 25)
  stepLiquids(g, 1 / 30)
  expect(liquidAt(s, C)).toBeCloseTo(0.01, 9)
  expect(m.first).toBeUndefined()
  setAirStock(g, T, { n2: 20 }, 25)
  stepLiquids(g, 1 / 30)
  expect(m.first).toBeUndefined()
  expect(sum(m.returned)).toBeCloseTo(0.01 * molesPerUnit('ch3oh'), 8)
})
test('双向口按净 mol 计量，气相换气不触发首滴，目标只触发一次', () => {
  const g = column(),
    s = g.world.space
  build(g, [panel(C, 1, 'valve', 1, 0.5)])
  const p = panelAt(s, C, 1)!
  const m = observe(g, 10)
  crossing(s, p, { n2: 5 }, 1, true)
  expect(m.first).toBeUndefined()
  s.elapsed = 5
  crossing(s, p, { water: 20 / molesPerUnit('water') }, 1)
  crossing(s, p, { ch3oh: 10 / molesPerUnit('ch3oh') }, 1)
  s.elapsed = 10
  crossing(s, p, { water: 10 / molesPerUnit('water') }, -1)
  expect(m.first).toBe(5)
  expect(m.reached).toBe(5)
  expect(results(m, 'ch3oh').purity).toBeCloseTo(0.5)
  build(g, [panel(C, 1, 'valve', 0.3, 0.5)])
  expect(s.process).toBe(m)
  build(g, [panel(C, 1, 'wall')])
  expect(s.process).toBeUndefined()
})
test('外接回流管单独绑定进料口，管存和回仓量不计为新进料', () => {
  const g = column(),
    s = g.world.space
  build(g, [panel(C, 3, 'outlet'), panel(H, 3, 'inlet')])
  const m = startProcess(g, C, faceKey(s, C, 1), faceKey(s, C, 3), 50, faceKey(s, H, 3))!
  crossing(s, panelAt(s, C, 3)!, { water: 10 }, 1)
  crossing(s, panelAt(s, H, 3)!, { water: 7 }, -1)
  expect(sum(m.feed)).toBe(0)
  expect(sum(m.inTransit!)).toBeCloseTo(3 * molesPerUnit('water'))
  crossing(s, panelAt(s, H, 3)!, { water: 4 }, -1)
  expect(sum(m.feed)).toBeCloseTo(molesPerUnit('water'))
})
test('带全回流计量窗的米制存档十轮 JSON 和 PF 码往返', async () => {
  let g = column(0.25, 0, 'ch3oh', 'water', 2500, metricSite())
  const s = g.world.space
  panelAt(s, C, 1)!.opening = 0
  addLiquid(s, C, { water: 1 }, 45)
  setAirStock(g, C, { n2: 1500 }, 35)
  const m = observe(g)
  stepLiquids(g, 1 / 30)
  expect(sum(m.returned)).toBeGreaterThan(0)
  for (let i = 0; i < 10; i++) {
    const [json, pf] = await checkpoint(g)
    expect(json.world.space.process).toEqual(m)
    expect(pf.world.space.process).toEqual(m)
    g = pf
  }
})
