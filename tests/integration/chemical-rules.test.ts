import { test, expect } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { EMERGENT_RULES, type ProcessRule } from '@/data/reactions'
import { indexRules, rankRoutes, drivingForce, type ReactionState } from '@/simulation/chemistry/routes'
import {
  reactionState,
  batchSpeed,
  contact,
  rankedBatches,
  gasInventory,
} from '@/simulation/chemistry/kinetics'
import { planSurface } from '@/simulation/chemistry/surface'
import { stepTankReaction } from '@/simulation/fluid/tankReactions'
import { beginThermalStep } from '@/simulation/thermal/process'

const reference: ReactionState = {
  gas: { n2: 500, o2: 500 },
  liquid: {},
  solids: {},
  partial: { n2: 0.5, o2: 0.5 },
  temp: 25,
  pressure: 0,
  catalyst: 1,
  area: 1,
  surface: false,
}
// Artificial tracers in a single test, not a production chemistry pathway.
const tracer: ProcessRule = {
  id: 'tracer',
  minTempC: 0,
  name: '示踪',
  equation: 'A ⇌ B',
  condition: '测试',
  isPhysical: false,
  duration: 1,
  heatPerBatch: 0,
  gasInputs: { n2: 100 },
  gasOutputs: { o2: 100 },
  catalytic: true,
  equilibrium: { gas: { n2: -1, o2: 1 }, logK: 0, referenceK: 298.15, slope: 500, band: 0.05 },
}

test('更换反应组分后通用平衡模型仍按浓度和温度选择方向，催化不会逆转方向', () => {
  expect(() => indexRules([{ ...tracer, contact: { medium: 'steam', minArea: 1, minL: 1 } }])).toThrow('介质')
  expect(() =>
    indexRules([{ ...tracer, equilibrium: { ...tracer.equilibrium!, gas: { unknown: 1 } } }]),
  ).toThrow('平衡组分')
  expect(() => indexRules([{ ...tracer, equilibrium: { ...tracer.equilibrium!, referenceK: 0 } }])).toThrow(
    '平衡参数',
  )
  const balanced = { ...reference, gas: { n2: 550, o2: 450 } }
  const index = indexRules([tracer])
  expect(drivingForce(balanced, tracer)).toBe(0)
  expect(rankRoutes({ ...balanced, catalyst: 10 }, index).rules).toHaveLength(0)
  expect(drivingForce({ ...balanced, temp: 50 }, tracer)).toBeLessThan(0)
  expect(drivingForce({ ...balanced, temp: 0 }, tracer)).toBeGreaterThan(0)
  expect(rankRoutes({ ...balanced, gas: { n2: 550, o2: 120 } }, index).rules).toEqual([tracer])
  expect(rankRoutes({ ...balanced, gas: { n2: 550, o2: 120 }, area: 0 }, index).rules).toHaveLength(0)
  const wet = { ...tracer, contact: { medium: 'water', minL: 0.5, minArea: 1 } }
  expect(rankRoutes({ ...reference, gas: { n2: 550 } }, indexRules([wet])).rules).toHaveLength(0)
  expect(
    rankRoutes({ ...reference, gas: { n2: 550 }, liquid: { water: 1 } }, indexRules([wet])).rules,
  ).toEqual([wet])
})

test('原料齐备但缺少接触介质或接触面时给出诊断，恢复后无需重复进料', () => {
  const b = createBuilding('tank', 0)
  const rule = { ...tracer, contact: { medium: 'water', minL: 0.5, minArea: 1 } }
  b.fluids = { n2: 500 }
  function candidates(area: number) {
    beginThermalStep(b, 800)
    contact(b, gasInventory(b), area, 1, 500)
    return rankedBatches(b, 1, [rule])
  }
  expect(candidates(1)).toEqual([])
  expect(b.thermal).toMatchObject({ limit: 'contact', candidate: rule.id })
  b.fluids.water = 0.5
  expect(candidates(0)).toEqual([])
  expect(b.thermal?.limit).toBe('contact')
  expect(candidates(1)).toEqual([rule])
  expect(b.thermal?.limit).toBeNull()
  expect(b.fluids).toEqual({ n2: 500, water: 0.5 })
})

test('相同局部条件在炉腔和罐内有相同的变换方向、速率和分压', () => {
  const tank = createBuilding('tank', 0),
    chamber = createBuilding('smelter', 0)
  tank.temp = chamber.chamberTemp = 500
  tank.fluids = { co: 560, steam: 560 }
  chamber.gasesIn = { ...tank.fluids }
  tank._capL = 500
  const compare = (b: typeof tank | typeof chamber) => {
    beginThermalStep(b, 800)
    contact(b, gasInventory(b), 1, 10, 500)
    const r = rankedBatches(b)[0]!
    expect(r.id).toBe('water_gas_shift')
    const speed = batchSpeed(b, r, 1)
    expect(batchSpeed(b, r, 1, 2)).toBeCloseTo(speed * 2)
    return { speed, drive: drivingForce(reactionState(b), r), partial: b.thermal?.kinetics?.partial }
  }
  expect(compare(tank)).toEqual(compare(chamber))
})

test('中途反向的驱动力暂停当前批次，恢复后不重复扣料或放热', () => {
  const b = createBuilding('tank', 0)
  b.fluids = { co: 430, steam: 430 }
  const step = (temp: number, t: number) => {
    b.temp = temp
    beginThermalStep(b, 1000)
    stepTankReaction(b, t, 1, true)
  }
  step(500, 0.7)
  const progress = b.progress,
    products = { ...b.fluids }
  expect(progress).toBeCloseTo(0.5)
  step(950, 2)
  expect(b.thermal?.limit).toBe('equilibrium')
  expect(b.temp).toBe(950)
  expect(b.progress).toBe(progress)
  expect(b.fluids).toEqual(products)
  step(500, 0.7)
  expect(b.activeRuleId).toBeNull()
  expect(b.fluids).toEqual({ h2: 430, co2: 430 })
  expect(b.temp).toBeCloseTo(507.2)
})

test('连续反应可按另一固体和介质结算，产物容量同时限制原料和吸放热', () => {
  const path: ProcessRule = {
    ...tracer,
    equilibrium: undefined,
    solidInputs: { iron_ingot: 1 },
    surface: { solid: 'iron_ingot', gas: 'n2', halfPressure: 0.2, label: '示踪' },
    heatPerBatch: 20,
  }
  const plan = planSurface(
    {
      ...reference,
      solids: { iron_ingot: 1 },
      capacity: 500,
      exposure: 1,
      speed: 1,
      tempReduction: 0,
      room: 2,
    },
    1,
    [path],
  )!
  expect(plan.products.o2! * plan.scale).toBeCloseTo(2)
  expect(plan.gas.n2! * plan.scale).toBeCloseTo(2)
  expect(plan.heat * plan.scale).toBeCloseTo(0.4)
  expect(plan.solids.iron_ingot! * plan.scale).toBeCloseTo(0.02)
  expect(() => indexRules([{ ...path, gasInputs: { o2: 1 } }])).toThrow('反应表面')
  expect(() => indexRules([...EMERGENT_RULES, { ...path, gasInputs: { water: 100 } }])).toThrow(/相态/)
})
