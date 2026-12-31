import { expect, test } from 'vitest'
import { drySite } from '../../scripts/metric-sites'
import { state, identical } from '../../scripts/perf/compare'
import { addLiquid } from '@/simulation/space/matter'
import { stepLiquids } from '@/simulation/space/liquid'
import { mixSpatialAir } from '@/simulation/space/atmosphere'
import { setAirStock } from '@/simulation/environment/air'
import { stepSpatialHeat } from '@/simulation/space/thermal'
import { shell } from '@/world/space/edit'
import { at, build } from '../../scripts/z-labs'
import { cellId } from '@/world/space/geometry'
import { stepEnvironmentTemperature } from '@/simulation/environment/temperature'

test('大面积水流后复用少量槽位，旧库存和方向读数不回写，稀有组分不串格', () => {
  const g = drySite(),
    s = g.world.space
  for (let x = 2; x < 15; x++)
    for (let y = 6; y < 21; y++) {
      const id = cellId(x, y, 0)
      addLiquid(s, id, { water: 100 * (1 + ((x * y) % 7)), carbonated_water: 1e-15 }, 25.01)
    }
  stepLiquids(g, 1 / 30)
  const snapshot = [...s.currents.values()]
  const before = structuredClone(snapshot)
  expect(before.length).toBeGreaterThan(80)
  for (let i = 0; i < 4; i++) {
    s.liquids.clear()
    s.momentum?.clear()
    addLiquid(s, at(i), { water: 441.23 }, 25)
    const cold = { ...g, ...structuredClone(state(g)) }
    stepLiquids(g, 1 / 30)
    stepLiquids(cold, 1 / 30)
    identical(state(g), state(cold), i, 'fresh parcel')
    for (const c of s.liquids.values())
      for (const l of c.layers) expect(l.fluids.carbonated_water).toBeUndefined()
  }
  expect(snapshot).toStrictEqual(before)
})
test('冷热面、气流与温度场在工作集扩缩后仍和新建缓冲结果完全一致', () => {
  const g = drySite(),
    w = g.world,
    s = w.space
  build(g, shell(at(), 8, 6, 1))
  for (let i = 0; i < 8; i++) {
    w.media.clear()
    if (i % 2 === 0) {
      for (let x = 0; x < 8; x++)
        for (let y = 0; y < 6; y++)
          setAirStock(g, at(x, y), { n2: 1100 + x * 5, ar: 0.1 * y, co2: 1e-32 }, 25 + x * 10)
    } else setAirStock(g, at(), { n2: 1200 }, 23)
    w.envTempGrid[7]![7] = i % 2 ? 25 : 125
    for (const p of s.panels.values()) p.temp = i % 2 ? 25 : 55
    const cold = { ...g, ...structuredClone(state(g)) }
    for (const f of [cold, g]) {
      mixSpatialAir(f)
      stepSpatialHeat(f, 1 / 30)
      stepEnvironmentTemperature(f, 1 / 30)
    }
    identical(state(g), state(cold), i, 'pooled contacts')
  }
})
