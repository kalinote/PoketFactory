import './mat-fixtures'
import { expect, test } from 'vitest'
import { CELL_L } from '@/data/scale'
import { addLiquid, sampleLiquid, takeLiquid } from '@/simulation/space/matter'
import { getLiquidTotal } from '@/simulation/fluid/properties'
import { exchangePhases } from '@/simulation/fluid/phaseChange'
import { stepHydraulics } from '@/simulation/hydraulics/solve'
import { liquidAt } from '@/world/space/geometry'
import { row, charge } from './hyd-helpers'
import { at, build } from './z-helpers'
import { stepLiquids } from '@/simulation/space/liquid'
import { shell } from '@/world/space/edit'
import { drySite } from '../../scripts/metric-sites'

test.each(['water', 'ch3oh', 'heavy', 'thick', 'molten_lead'])(
  'H8 按配置的密度、相态和黏度自流 %s',
  (key) => {
    const { g, s, a, d, source, target, total } = row(0, 0)
    const temp = key === 'molten_lead' ? 410 : 25
    const fluid = { [key]: 100 }
    addLiquid(s, at(), { [key]: 1800 }, temp)
    for (let x = 1; x <= 3; x++) charge(g, at(x), fluid, temp)
    stepHydraulics(g, 1 / 30)
    expect(source.rate).toBeGreaterThan(0)
    expect(target.rate).toBeCloseTo(-source.rate!, 8)
    expect(a.fluids[key]).toBeCloseTo(100)
    expect(a.temp).toBeCloseTo(temp, 5)
    expect(d.fluids[key]).toBeCloseTo(100)
    expect(s.liquids.get(at(4))?.layers[0]?.fluids[key]).toBeCloseTo(source.rate! / 30, 8)
    expect(liquidAt(s, at()) + liquidAt(s, at(4)) + total()).toBeCloseTo(2100, 7)
    if (key === 'molten_lead') {
      const rate = source.rate!
      d.temp = 100
      exchangePhases(d, 0.1, 10000)
      expect(d.frozen?.[key]).toBeGreaterThan(0)
      stepHydraulics(g, 1 / 30)
      expect(source.rate!).toBeLessThan(rate)
      expect(getLiquidTotal(d.fluids) + d.frozen![key]!).toBeCloseTo(100)
    }
  },
)

test('H8 跨两层的浸没狭缝按湿面积取样，未浸没部分不产液', () => {
  for (const [height, span, heavy] of [
    [0.2, 0, 1],
    [0.7, 0, 0],
    [0.55, 0.4, 0.375],
  ] as const) {
    const { g, s, source, a } = row(0, 0)
    addLiquid(s, at(), { heavy: CELL_L * 0.5, light: CELL_L * 0.4 }, 25)
    source.span = span
    source.height = height
    stepHydraulics(g, 1 / 30)
    expect(source.rate).toBeGreaterThan(0)
    expect((a.fluids.heavy ?? 0) / a.volL).toBeCloseTo(heavy, 7)
    expect((a.fluids.light ?? 0) / a.volL).toBeCloseTo(1 - heavy, 7)
    expect(a.volL + liquidAt(s, at())).toBeCloseTo(CELL_L * 0.9, 7)
    source.height = 0.99
    source.span = 0
    stepHydraulics(g, 1 / 30)
    expect(source.rate).toBe(0)
  }
})

test('H8 相同压头下高黏料减流，混溶液按原比例转移，不跨管段瞬移', () => {
  const rate = (key: string) => {
    const { g, s, source } = row(0, 0)
    addLiquid(s, at(), { [key]: 800 }, 25)
    stepHydraulics(g, 1 / 30)
    return source.rate!
  }
  expect(rate('thick')).toBeLessThan(rate('heavy'))
  const { g, s, source, a, d } = row(0, 0, 'pipe', true)
  addLiquid(s, at(), { water: 800, ch3oh: 400 }, 25)
  stepHydraulics(g, 1 / 30)
  expect(a.fluids.ch3oh).toBeCloseTo(source.rate! / 90, 7)
  expect(d.fluids.ch3oh).toBeUndefined()
  expect(s.liquids.get(at(4))!.layers[0]!.fluids.ch3oh).toBeUndefined()
})

test('H8 闭环同一步热回流和冷取液，原抽样携带的热量只扣一次', () => {
  const { g, s } = row(0, 0)
  addLiquid(s, at(), { water: 100 }, 20)
  const original = sampleLiquid(s, at())!
  addLiquid(s, at(), { water: 10 }, 75)
  expect(takeLiquid(g, at(), original, 10)).toBeCloseTo(10)
  expect(liquidAt(s, at())).toBeCloseTo(100)
  expect(sampleLiquid(s, at())?.temp).toBeCloseTo((90 * 20 + 10 * 75) / 100, 8)
})

test('H8 密闭满格相邻混溶液等量互换，热容量不同也保持各组分和总显热', () => {
  const g = drySite(),
    s = g.world.space
  build(g, shell(at(), 2, 1, 1))
  addLiquid(s, at(), { water: CELL_L }, 18)
  addLiquid(s, at(1), { ch3oh: CELL_L }, 39)
  const contents = () => [0, 1].map((i) => s.liquids.get(at(i))!.layers[0]!)
  const sum = (key: 'water' | 'ch3oh' | 'heat') =>
    contents().reduce((v, l) => v + (key === 'heat' ? l.temp * l.capacity : (l.fluids[key] ?? 0)), 0)
  const heat = sum('heat')
  for (let i = 0; i < 60; i++) stepLiquids(g, 1 / 30)
  for (const m of contents()) {
    expect(m.liters).toBeCloseTo(CELL_L, 7)
    expect(m.fluids.ch3oh).toBeGreaterThan(0)
    expect(m.fluids.water).toBeGreaterThan(0)
  }
  expect(sum('water')).toBeCloseTo(CELL_L, 7)
  expect(sum('ch3oh')).toBeCloseTo(CELL_L, 7)
  expect(sum('heat')).toBeCloseTo(heat, 6)
})
