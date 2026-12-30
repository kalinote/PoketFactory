import { expect, test, vi } from 'vitest'
import { metricSite } from '../../scripts/metric-sites'
import { at, build, place } from '../../scripts/z-labs'
import { panel } from '../../scripts/column'
import { shell } from '@/world/space/edit'
import { stepPorts } from '@/simulation/space/ports'
import { isBelt } from '@/buildings/guards'
import { isItemId } from '@/data/items'
import { readAir, airStock, setAirStock } from '@/simulation/environment/air'
import { spatialRules, reactCell } from '@/simulation/space/chemistry'
import { measureReactions } from '@/simulation/space/reactionMeter'
import { addLiquid } from '@/simulation/space/matter'
import { charge } from '@/data/bed'
import type { ProcessRule } from '@/data/reactions'
import { checkpoint } from './experiment'
import { spatialBalance } from '@/simulation/fluid/balance'
vi.mock('@/data/species', async (original) => {
  const d = await original<typeof import('@/data/species')>()
  return {
    ...d,
    SUBSTANCES: {
      ...d.SUBSTANCES,
      sample_s: { ...d.SUBSTANCES.c, name: '示踪固体', fuel: undefined, molarMass: 10 },
      sample_g: {
        ...d.SUBSTANCES.n2,
        name: '示踪气体',
        gas: { key: 'sample_g', defaultTemp: 25 },
        molarMass: 10,
        gasDensity: 0.001,
      },
      sample_out: {
        ...d.SUBSTANCES.n2,
        name: '示踪产物',
        gas: { key: 'sample_out', defaultTemp: 25 },
        molarMass: 20,
        gasDensity: 0.002,
      },
    },
  }
})
vi.mock('@/data/items', async (original) => {
  const d = await original<typeof import('@/data/items')>()
  const ITEMS = { ...d.ITEMS, sample_s: { ...d.ITEMS.coal, name: '示踪料', massG: 50 } }
  return { ...d, ITEMS, isItemId: (k: string) => Object.hasOwn(ITEMS, k) }
})
const route: ProcessRule = {
  id: 'sample',
  name: '表面示踪',
  equation: '2A + 2B → 2C',
  condition: '示踪',
  isPhysical: false,
  heatPerBatch: 0,
  minTempC: 10,
  duration: 2,
  solidInputs: { sample_s: 2 },
  gasInputs: { sample_g: 100 },
  gasOutputs: { sample_out: 100 },
  surface: { solid: 'sample_s', gas: 'sample_g', halfPressure: 0.05, label: '示踪' },
  spatial: { base: 1, coefficient: 2, minPartial: { sample_g: 0.02 } },
}
test('P5-E 只替换数据，普通料口与新计量、条件、读档和余料', async () => {
  const g = metricSite(),
    s = g.world.space,
    id = at()
  build(g, [...shell(id, 1, 1, 1), panel(id, 3, 'charge')])
  const belt = place(g, -1, 0, 0, 'belt', 1)
  g.runtime.creativeMode = false
  const type = 'sample_s'
  if (!isItemId(type) || !isBelt(belt)) throw Error()
  const c = charge(type)!
  const rules = spatialRules([route])
  setAirStock(g, id, { sample_g: 2, ar: 50 }, 25)
  for (let i = 0; i < 2; i++) {
    belt.item = { type, progress: 1, temp: 25, fromDir: 3 }
    stepPorts(g, 1 / 30)
    expect(belt.item).toBeNull()
  }
  expect(reactCell(g, id, 0.2, undefined, rules)[0]!.reason).toContain('分压')
  setAirStock(g, id, { sample_g: 180, ar: 50 }, 25)
  const m = measureReactions(g, id)
  reactCell(g, id, 0.2, undefined, rules)
  const n = m.net.sample!
  expect(n).toBeGreaterThan(0)
  const before = spatialBalance(g, [id]).moles
  expect(before.sample_s).toBeCloseTo(10 - 2 * n, 8)
  expect(before.sample_out).toBeCloseTo(2 * n, 8)
  expect(before.sample_g).toBeCloseTo(18 - 2 * n, 8)
  expect(airStock(readAir(g, id)).ar).toBeCloseTo(50)
  belt.dir = 3
  stepPorts(g, 1 / 30)
  expect(belt.item?.type).toBe(type)
  const left = s.deposits.get(id)!.amounts[c.key]! / c.units
  expect(left).toBeGreaterThan(0)
  expect(left).toBeLessThan(1)
  belt.item = null
  stepPorts(g, 1 / 30)
  expect(belt.item).toBeNull()
  for (const q of await checkpoint(g)) {
    expect(q.world.space.deposits.get(id)!.amounts[c.key]! / c.units).toBeCloseTo(left, 10)
    expect(q.world.space.chemistry!.net.sample).toBe(n)
  }
})
test('P5-E 相态、设备能力、催化与液面活度必须满足显式条件', () => {
  const g = metricSite(),
    id = at()
  const r: ProcessRule = {
    ...route,
    solidInputs: null,
    surface: undefined,
    contact: { medium: 'water', minL: 1, minArea: 0.05 },
    spatial: { base: 1, minActivity: { water: 0.8 } },
  }
  expect(spatialRules([{ ...r, spatial: undefined }])).toEqual([])
  expect(() => spatialRules([{ ...r, machine: 'test' }])).toThrow()
  expect(() => spatialRules([{ ...r, isPhysical: true }])).toThrow()
  expect(() => spatialRules([{ ...r, spatial: { base: -1 } }])).toThrow()
  setAirStock(g, id, { sample_g: 500 }, 25)
  const run = (p: ProcessRule) => reactCell(g, id, 0.2, undefined, spatialRules([p]))[0]!
  expect(run(r).reason).toContain('介质')
  addLiquid(g.world.space, id, { water: 10 }, 25)
  expect(run(r).rate).toBeGreaterThan(0)
  expect(() => run({ ...r, spatial: { base: 1, minActivity: { water: 1.1 } } })).toThrow()
  addLiquid(g.world.space, id, { ch3oh: 20 }, 25)
  expect(run(r).reason).toContain('活度')
  expect(
    run({ ...r, catalytic: true, spatial: { base: 0, catalyst: { item: 'iron_ingot', boost: 1 } } }).reason,
  ).toContain('催化')
})

import { routes, reachable } from '@/progression/routes'
import { measure } from '@/simulation/fluid/probes'
import { siteOf } from '@/world/space/geometry'
test('P6 / P7 新物质和新反应仅注入数据，指南显示缺料与反应，浓度按本地气相计算', () => {
  const g = metricSite(),
    id = at()
  const list = routes(g, [route])
  const generated = list.find((r) => r.to.includes('sample_out'))!
  expect(generated.from).toEqual(['sample_s', 'sample_g'])
  expect(reachable(list).has('sample_out')).toBe(false)
  setAirStock(g, id, { sample_g: 200, ar: 300 }, 25)
  expect(measure(g, { ...siteOf(id), kind: 'cell' }, 'fraction', 'sample_g').value).toBeCloseTo(40)
})
