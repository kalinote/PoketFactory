import { expect, test, vi } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import type { ItemId } from '@/data/items'
import { couples, compileCouples, splitPaths, cellLimits } from '@/data/electrochem'
import { halfReactions } from '@/data/redox'
import { ELECTROCHEM_SYSTEMS } from '@/data/reactions'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { stepCell } from '@/simulation/electricity/cell'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { stepElectrolyzer } from '@/simulation/production/electrolyzer'
import { experiment, checkpoint } from './experiment'

// Catalog additions only. The test metal gets a substance, item, salt,
// half-reaction and stable wire IDs. No Zn/Cu pair or machine is defined.
vi.mock('@/data/species', async (original) => {
  const m = await original<typeof import('@/data/species')>()
  return {
    ...m,
    SUBSTANCES: {
      ...m.SUBSTANCES,
      zn: { ...m.SUBSTANCES.fe, formula: 'Zn', name: '锌', gas: undefined, liquid: undefined },
    },
  }
})
vi.mock('@/data/items', async (original) => {
  const m = await original<typeof import('@/data/items')>()
  return {
    ...m,
    ITEMS: { ...m.ITEMS, zn: { ...m.ITEMS.iron_ingot, name: '锌锭' } },
    isItemId: (k: string) => k === 'zn' || m.isItemId(k),
  }
})
vi.mock('@/data/solutions', async (original) => {
  const m = await original<typeof import('@/data/solutions')>()
  return {
    ...m,
    SOLUTIONS: { ...m.SOLUTIONS, znso4: { ...m.SOLUTIONS.feso4, name: '硫酸锌溶液', formula: 'ZnSO₄(aq)' } },
  }
})
vi.mock('@/data/redox', async (original) => {
  const m = await original<typeof import('@/data/redox')>()
  return {
    ...m,
    halfReactions: [
      ...m.halfReactions,
      {
        id: 'zn',
        label: '锌',
        electrons: 2,
        channel: 'proton',
        potentialV: -0.76,
        reduction: { h2so4: 0.001, znso4: -0.001 },
        donor: {
          plate: 'zn',
          lossV: 0.02,
          resistanceV: 0,
          minMedium: 1e-9,
          electronRate: 360,
          currentKA: 250,
          wearPerSecond: 1 / 14,
        },
      },
    ],
  }
})
vi.mock('@/persistence/codec/tables', async (original) => {
  const m = await original<typeof import('@/persistence/codec/tables')>()
  return {
    ...m,
    ITEM_LIST: [...m.ITEM_LIST, 'zn'],
    FLUID_LIST: [...m.FLUID_LIST, 'znso4'],
    SUBSTANCE_LIST: [...m.SUBSTANCE_LIST, 'zn'],
  }
})

test('匹配不依赖声明次序，电子最小公倍数给出水电解的两股产物，离子通路不能跨介质', () => {
  expect(compileCouples([...halfReactions].reverse())).toEqual(couples)
  expect(couples.every((c) => c.positive.channel === c.negative.channel)).toBe(true)
  expect(couples.find((c) => c.negative.id === 'methanol' && c.positive.id === 'o2')?.electrons).toBe(12)
  const split = splitPaths.find((p) => p.feed === 'water')!
  expect(split.pair.electrons).toBe(4)
  expect(split.cathode.amount).toBeCloseTo(2 * split.anode.amount)
  expect(split.cathode.key).toBe('h2')
  expect(split.anode.key).toBe('o2')
  expect(() => compileCouples([...halfReactions, halfReactions[0]!])).toThrow('冲突')
  const fe = halfReactions.find((h) => h.id === 'fe')!
  expect(() => compileCouples([{ ...fe, electrons: 0 }])).toThrow('电子数无效')
  expect(() => compileCouples([{ ...fe, donor: { ...fe.donor!, plate: 'copper_ingot' } }])).toThrow(
    '电极不匹配',
  )
  expect(() => compileCouples([{ ...fe, donor: { ...fe.donor!, currentKA: -1 } }])).toThrow('速率或损耗无效')
})

test('锌配铜仅复用已有析氢，开路、无介质、限载、排气积压、存读档与疏通均按实结算', async () => {
  const { g, x, y } = experiment()
  const cell = createBuilding('cell', 1)
  setBuildingAt(g, x, y, cell)
  expect(tryInsertItem(g, x, y, 'zn' as ItemId, 1)).toBe(true)
  expect(tryInsertItem(g, x, y, 'copper_ingot', 1)).toBe(true)
  cell.electrolyte = { h2so4: 10 }
  cell.circuit = 'open'
  stepCell(g, x, y, cell, 1)
  expect(cell.voltageV).toBeCloseTo(0.76)
  expect(cell.genKW).toBe(0)
  expect(cell.electrodeWear).toBeUndefined()
  expect(cell.electrolyte.h2so4).toBe(10)
  cell.circuit = 'rated'
  cell.electrolyte = {}
  stepCell(g, x, y, cell, 1)
  expect(cell.stateTag).toContain('缺少')
  expect(cell.genKW).toBe(0)
  cell.electrolyte = { h2so4: 10 }
  cell.closedMask = 2
  cell.gasOutBuf = { h2: cellLimits.gasProduct - 90 }
  stepCell(g, x, y, cell, 1)
  expect(cell.activeSystemId).toBe('zn_h2')
  expect(ELECTROCHEM_SYSTEMS[cell.activeSystemId!]).toBeUndefined()
  expect(cell.genKW).toBe(0)
  expect(cell.testKW).toBeCloseTo(87.5)
  expect(cell.energy?.electrical?.currentKA).toBeCloseTo(125)
  expect(cell.electrodeWear?.zn).toBeCloseTo(1 / 28)
  expect(cell.energy?.electrical?.wearFraction).toBeCloseTo(1 / 28)
  expect(cell.liqOutBuf.znso4).toBeCloseTo(0.09)
  expect(cell.electrolyte.h2so4).toBeCloseTo(9.91)
  expect(cell.gasOutBuf.h2).toBeCloseTo(cellLimits.gasProduct)
  for (const state of [g, ...(await checkpoint(g))]) {
    const b = getBuildingAt(state, x, y)
    if (b?.type !== 'cell') throw new Error('电化学槽丢失')
    stepCell(state, x, y, b, 1)
    expect(b.genKW).toBe(0)
    expect(b.stateTag).toContain('堵塞')
    expect(b.electrodeWear?.zn).toBeCloseTo(1 / 28, 5)
    b.closedMask = 0
    stepCell(state, x, y, b, 1)
    expect(b.genKW).toBe(0)
    expect(b.testKW).toBeCloseTo(175)
    expect(b.electrodeWear?.zn).toBeCloseTo(3 / 28, 5)
    expect(b.cathode.map((s) => s.type)).toEqual(['copper_ingot'])
    expect(b.energy?.products).toMatchObject({ h2: 180, znso4: 0.18 })
  }
})

test('正式材料中铁配铜在酸中析氢，加入氧气后可选择更高电势的正极反应', () => {
  const { g, x, y } = experiment()
  const b = createBuilding('cell', 1)
  b.circuit = 'rated'
  b.anode = [{ type: 'iron_ingot', temp: 25 }]
  b.cathode = [{ type: 'copper_ingot', temp: 25 }]
  b.electrolyte = { h2so4: 5 }
  stepCell(g, x, y, b, 1)
  expect(b.activeSystemId).toBe('fe_cu_voltaic')
  expect(b.voltageV).toBeCloseTo(0.38)
  b.gasIn = { o2: 200 }
  stepCell(g, x, y, b, 1)
  expect(b.activeSystemId).toBe('fe_o2')
  expect(b.energy?.electrical?.openV).toBeCloseTo(1.67)
  expect(b.energy?.products.water).toBeGreaterThan(0)
  expect(b.energy?.products.h2).toBeUndefined()
  expect(b.gasIn.o2).toBeLessThan(200)
  expect(b.cathode[0]?.type).toBe('copper_ingot')
})

test('两台并联槽按相同电网快照均分负载，断开用电设备后均停止耗材', () => {
  const { g, x, y } = experiment()
  const machines = [0, 1].map((dy) => {
    const b = createBuilding('cell', 1)
    b.circuit = 'grid'
    b.anode = [{ type: 'iron_ingot', temp: 25 }]
    b.cathode = [{ type: 'copper_ingot', temp: 25 }]
    b.electrolyte = { h2so4: 5 }
    setBuildingAt(g, x, y + dy, b)
    return b
  })
  setBuildingAt(g, x + 2, y, createBuilding('terminal', 0))
  setBuildingAt(g, x + 3, y, createBuilding('miner', 0))
  recomputePowerGrid(g)
  for (let i = 0; i < 3; i++) {
    machines.forEach((b, dy) => stepCell(g, x, y + dy, b, 1))
    recomputePowerGrid(g)
    expect(g.world.powerState.totalDemand).toBeGreaterThan(0)
    for (const b of machines) expect(b.genKW).toBeCloseTo(g.world.powerState.totalDemand / 2)
  }
  setBuildingAt(g, x + 3, y, null)
  recomputePowerGrid(g)
  for (const [dy, b] of machines.entries()) {
    const wear = b.ironConsFrac
    stepCell(g, x, y + dy, b, 1)
    expect(b.genKW).toBe(0)
    expect(b.ironConsFrac).toBe(wear)
  }
})

test('水电解和铅酸充电均需要足够外压，中途读档不会重置极板和电压', async () => {
  const { g, x, y } = experiment()
  const b = createBuilding('cell', 1)
  b.anode = [{ type: 'lead_ingot', temp: 25 }]
  b.cathode = [{ type: 'pbo2', temp: 25 }]
  b.electrolyte = { h2so4: 1.2 }
  b.cellMode = 'discharge'
  setBuildingAt(g, x, y, b)
  setBuildingAt(g, x + 1, y + 1, createBuilding('terminal', 0))
  for (let i = 0; i < 4; i++) setBuildingAt(g, x + i, y + 2, createBuilding('assembler', 0))
  recomputePowerGrid(g)
  stepCell(g, x, y, b, 9)
  expect(b.genKW).toBeCloseTo(140)
  b.cellMode = 'charge'
  b.biasV = 2
  for (let i = 0; i < 5; i++) setBuildingAt(g, x + i, y + 2, createBuilding('solar', 0))
  setBuildingAt(g, x + 1, y + 1, createBuilding('terminal', 0))
  recomputePowerGrid(g)
  stepCell(g, x, y, b, 1)
  expect(b.stateTag).toContain('电压不足')
  expect(b.pbRxnProg).toBeCloseTo(0.5)
  b.biasV = 2.4
  stepCell(g, x, y, b, 2.1)
  expect(b.pbRxnProg).toBeCloseTo(0.4)
  b.circuit = 'open'
  const el = Object.assign(createBuilding('electrolyzer', 1), {
    powered: true,
    powerRatio: 1,
    biasV: 1.4,
    waterInL: 2,
  })
  setBuildingAt(g, x + 3, y, el)
  setBuildingAt(g, x + 4, y, createBuilding('pipe', 1))
  setBuildingAt(g, x + 3, y + 1, createBuilding('pipe', 1))
  stepElectrolyzer(g, x + 3, y, el, 0.1)
  expect(el.stateTag).toContain('电压不足')
  expect(el.energy?.drawKW).toBe(0)
  for (const state of [g, ...(await checkpoint(g))]) {
    const cell = getBuildingAt(state, x, y)
    const splitter = getBuildingAt(state, x + 3, y)
    if (cell?.type !== 'cell' || splitter?.type !== 'electrolyzer') throw new Error('设备丢失')
    expect(cell.circuit).toBe('open')
    expect(cell.biasV).toBe(2.4)
    expect(cell.pbRxnProg).toBeCloseTo(0.4, 5)
    expect(splitter.biasV).toBe(1.4)
    expect(splitter.waterInL).toBe(2)
    stepCell(state, x, y, cell, 1)
    expect(cell.chargeKW).toBe(0)
    splitter.biasV = 1.8
    stepElectrolyzer(state, x + 3, y, splitter, 0.1)
    expect(splitter.energy?.drawKW).toBeGreaterThan(0)
    expect(splitter.waterInL).toBeLessThan(2)
  }
})
