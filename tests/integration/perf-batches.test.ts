import type { Amounts } from '@/core/types/material'
import { expect, test } from 'vitest'
import { drySite } from '../../scripts/metric-sites'
import { at, build } from '../../scripts/z-labs'
import { shell } from '@/world/space/edit'
import { gasLink, gasPassage } from '@/world/space/links'
import { adjacent, gasVolume, panelAt, FACES } from '@/world/space/geometry'
import { addLiquid } from '@/simulation/space/matter'
import { hydraulic, layer } from '@/simulation/fluid/liquids'
import { mixtureCapacity } from '@/simulation/thermal/physics'
import { setAirStock, commitAirStock } from '@/simulation/environment/air'
import { mixSpatialAir } from '@/simulation/space/atmosphere'
import { stepSpatialHeat } from '@/simulation/space/thermal'
import { state, identical } from '../../scripts/perf/compare'
import { panel } from '../../scripts/column'
import { SOLUTIONS } from '@/data/fluids'

test('液层在两种注册顺序下保留原来的密度、黏度、热导率和双精度热容', () => {
  const loaded = Object.keys(SOLUTIONS).find(
    (k) => SOLUTIONS[k]!.solvent === 'water' && SOLUTIONS[k]!.absorption,
  )!
  expect(loaded).toBeTruthy()
  for (const stock of [
    { water: 2e-20 },
    { water: 7.532, [loaded]: 1e-30 },
    { [loaded]: 0.03, water: 1047.298 },
  ]) {
    const v = layer(stock, 14)
    expect(v).toMatchObject(hydraulic(stock))
    expect(v.capacity).toBe(mixtureCapacity(stock))
    expect(Object.keys(v.fluids)).toEqual(Object.keys(stock))
  }
  expect(() => layer({}, 26)).toThrow()
  expect(() => layer({ water: NaN }, 26)).toThrow()
  expect(() => layer({ water: 2, n2: 3 }, 26)).toThrow()
})
test('独占气体库存归一化与公共库存路径逐字段一致，不转移共享背景的所有权', () => {
  const g = drySite(),
    id = at()
  const inputs: Amounts[] = [
    { n2: 0, ar: 0 },
    { n2: 1e-27, ar: 0, co2: 86.5432109876, o2: 1700.22 },
    { n2: 57.4, ar: 6.11 },
  ]
  for (const input of inputs) {
    const source = { ...input }
    setAirStock(g, id, source, 9000)
    const expected = g.world.media.get(id)!
    expect(source).toEqual(input)
    commitAirStock(g, id, source, 9000)
    identical(expected, g.world.media.get(id), 0, 'fractions')
  }
})
test('气体批次仅复用不变的连接，开闭、淹没、干涸和拆板与冷启动同一步生效', () => {
  const g = drySite(),
    w = g.world,
    s = w.space
  const a = at(),
    b = at(1)
  build(g, [...shell(a, 2, 1, 1), panel(a, 1, 'valve', 0, 0.5)])
  const gate = panelAt(s, a, 1)!
  for (let i = 0; i < 12; i++) {
    if (i === 8) build(g, [{ action: 'remove', cell: a, dir: 1 }])
    gate.opening = i % 2
    if (i === 3) addLiquid(s, b, { water: 1500 }, 30)
    if (i === 6) s.liquids.delete(b)
    setAirStock(g, a, { n2: 1000, ar: 1e-14 }, 37)
    setAirStock(g, b, { o2: 75 }, 16)
    for (const d of FACES) {
      const n = adjacent(s, a, d)
      expect(
        gasPassage(w, a, d, n, panelAt(s, a, d), gasVolume(w, a), n < 0 ? undefined : gasVolume(w, n)),
      ).toBe(gasLink(w, a, d))
    }
    const cold = { ...g, ...structuredClone(state(g)) }
    for (const model of [g, cold]) {
      mixSpatialAir(model)
      stepSpatialHeat(model, 1 / 30)
    }
    identical(state(g), state(cold), i, 'air')
  }
})
