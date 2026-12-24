import { expect, test } from 'vitest'
import { getChamberStats } from '@/buildings/chambers'
import { createBuilding } from '@/buildings/factory'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { cellLimits } from '@/data/electrochem'
import { SOLUTIONS } from '@/data/fluids'
import { fillCellFeed, fillChamber } from '@/simulation/fluid/feed'
import { releaseFeedGas } from '@/simulation/fluid/feedSolutions'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { stepCell } from '@/simulation/electricity/cell'
import { stepChamber } from '@/simulation/thermal/chamber'
import { checkpoint, experiment } from './experiment'

const rule = SOLUTIONS.carbonated_water!.absorption!

test('天然混合进料按溶剂合计限容，预检不扣料，未支持的杂质阻止整股进料', () => {
  const { g, x, y } = experiment()
  const b = createBuilding('furnace', 1)
  setBuildingAt(g, x, y, b)
  const stats = getChamberStats(g, x, y)
  b.waterInL = stats.liquidInCap - 1
  const feed = { water: 3, carbonated_water: 1 }
  function charge(preview = false) {
    return fillChamber(b, stats, feed, 'liquid', 4, 'low', 25, preview)
  }
  expect(fillChamber(b, stats, { ...feed, feso4: 0.00001 }, 'liquid', 1, 'low', 25)).toBe(0)
  expect(charge(true)).toBeCloseTo(1)
  expect(b.liquidFeed?.carbonated_water ?? 0).toBe(0)
  expect(b.waterInL).toBeCloseTo(stats.liquidInCap - 1)
  expect(charge()).toBeCloseTo(1)
  expect(b.liquidFeed?.carbonated_water).toBeCloseTo(0.25)
  expect(b.waterInL).toBeCloseTo(stats.liquidInCap - 0.25)
  expect(charge()).toBe(0)
  expect(fillChamber(b, stats, { water: 1 }, 'liquid', 1, 'low', 25)).toBe(0)
  expect(feed).toEqual({ water: 3, carbonated_water: 1 })
})

test('解吸同时受余热、集气空间与分压制约，解吸焓和两相库存相符', () => {
  const stock = { water: 1, carbonated_water: 1 }
  const out = { co2: 0 }
  const release = (room: number, temp: number) => releaseFeedGas(stock, out, 100, room, temp, 2, 50)
  expect(release(0, 100)).toBe(0)
  expect(release(10, -40)).toBe(0)
  expect(stock.carbonated_water).toBe(1)
  expect(release(0.12, 101)).toBeCloseTo(-0.12 * rule.heat)
  expect(out.co2).toBeCloseTo(0.12)
  expect(out.co2 + stock.carbonated_water * rule.slPerL).toBeCloseTo(rule.slPerL)
  expect(stock.water + stock.carbonated_water).toBeCloseTo(2)
  out.co2 = 5000
  expect(release(10, 20)).toBe(0)
})

test('热炉接收含气河水，余气进入尾气缓冲，停机和两种读档不丢失组分', async () => {
  const { g, x, y } = experiment()
  const b = createBuilding('furnace', 1)
  setBuildingAt(g, x, y, b)
  b.chamberTemp = 60
  b.targetTempC = 0
  const stats = getChamberStats(g, x, y)
  expect(fillChamber(b, stats, { carbonated_water: 1 }, 'liquid', 1, 'low', 25)).toBe(1)
  stepChamber(g, x, y, b, 0.5)
  expect(b.thermal?.phase).toBeLessThan(0)
  for (const state of [g, ...(await checkpoint(g))]) {
    const c = getBuildingAt(state, x, y)
    if (c?.type !== 'furnace') throw Error('热炉缺失')
    const bound = c.liquidFeed?.carbonated_water ?? 0
    expect(c.waterInL).toBeGreaterThan(0)
    expect(bound + c.waterInL).toBeCloseTo(1, 3)
    expect(bound * rule.slPerL + c.gasOutBuf.co2!).toBeCloseTo(rule.slPerL, 3)
  }
})

test('电化学槽可以接收含气介质，未接管时留存副气且不能当电解产物计功', () => {
  const { g, x, y } = experiment()
  const b = createBuilding('cell', 1)
  setBuildingAt(g, x, y, b)
  b.cellMode = 'electrolysis'
  const feed = { water: 1, carbonated_water: 1 }
  expect(fillCellFeed(b, 'liquid', feed, 4, true)).toBe(2)
  expect(getFluidTotal(b.electrolyte)).toBe(0)
  expect(fillCellFeed(b, 'liquid', feed, 4)).toBe(2)
  stepCell(g, x, y, b, 0.5)
  expect(b.thermal?.phase).toBeLessThan(0)
  expect(b.gasOutBuf.co2).toBeGreaterThan(0)
  expect(getFluidTotal(b.electrolyte)).toBeCloseTo(2)
  expect(b.electrolyte.carbonated_water! * rule.slPerL + b.gasOutBuf.co2!).toBeCloseTo(rule.slPerL)
  expect(b.energy?.drawKW).toBe(0)
  expect(b.energy?.generationKW).toBe(0)
  expect(b.energy?.products).toEqual({})
  expect(fillCellFeed(b, 'liquid', { water: 30 }, 30)).toBeCloseTo(cellLimits.liquid - 2)
})
