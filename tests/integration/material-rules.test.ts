import { expect, test, vi } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { compileFluids, FLUIDS } from '@/data/fluids'
import { ITEMS, type ItemId } from '@/data/items'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { rankedBatches } from '@/simulation/chemistry/kinetics'
import { beginThermalStep } from '@/simulation/thermal/process'
import { stepTankReaction } from '@/simulation/fluid/tankReactions'
import { SUBSTANCES, resolveSubstanceId } from '@/data/substances'
import { liquidRules } from '@/data/phase'
import { isAqueous } from '@/simulation/environment/media'
import { getSubstancePhase } from '@/simulation/chemistry/substances'
import { getSubstancePhasePoints } from '@/simulation/chemistry/phase'
import { exchangePhases } from '@/simulation/fluid/phaseChange'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import { getFluidPhasePoints, getFluidTotal } from '@/simulation/fluid/properties'

// Only amend the source catalog. All lookup tables, solvers and devices remain real.
vi.mock('@/data/species', async (importOriginal) => {
  const data = await importOriginal<typeof import('@/data/species')>()
  const fluid = (id: string, dHvap = 40650) => ({
    ...data.SUBSTANCES.h2o,
    name: id,
    formula: 'X',
    legacyBoilRule: undefined,
    liquid: { key: id, defaultTemp: 25 },
    gas: { key: id + '_g', defaultTemp: 150 },
    dHvap,
  })
  return {
    ...data,
    SUBSTANCES: {
      ...data.SUBSTANCES,
      test_x: fluid('test_x'),
      test_y: fluid('test_y', 20325),
      incomplete: { ...fluid('incomplete', 0), vaporExchange: false as const },
    },
  }
})

vi.mock('@/data/items', async (original) => {
  const m = await original<typeof import('@/data/items')>()
  return {
    ...m,
    ITEMS: { ...m.ITEMS, test_x: { ...m.ITEMS.iron_ingot, name: '示踪冰' } },
    isItemId: (k: string) => k === 'test_x' || m.isItemId(k),
  }
})

test('新固体登记后自动获得熔化路径，部分熔化和继续供热共用同一份潜热', () => {
  const tank = createBuilding('tank', 0)
  tank.solids = [{ type: 'test_x' as ItemId, temp: -2 }]
  tank.fluids.test_x = 0.1
  expect(rankedBatches(tank).map((r) => r.id)).toEqual(['test_x_melting'])
  tank.fluids = {}
  const rule = CHEMICAL_REACTIONS.test_x_melting!
  const heat = liquidRules.get('test_x')!.fusion
  expect(rule.heatPerBatch).toBe(-heat)
  expect(rule.minTempC).toBe(0)
  function step(temp: number) {
    tank.temp = temp
    beginThermalStep(tank, 500)
    stepTankReaction(tank, 1, 1, true)
    return 500 * (temp - tank.temp)
  }
  expect(step(-2)).toBe(0)
  expect(tank.solids).toHaveLength(1)
  const used = step(1)
  expect(tank.progress).toBeGreaterThan(0)
  expect(tank.progress).toBeLessThan(1)
  expect(used).toBeCloseTo(heat * tank.progress)
  expect(step(35) + used).toBeCloseTo(heat)
  expect(tank.solids).toHaveLength(0)
  expect(tank.fluids.test_x).toBeCloseTo(1)
  for (const [id, liquid] of [
    ['iron_melting', 'molten_iron'],
    ['copper_melting', 'molten_copper'],
    ['lead_melting', 'molten_lead'],
    ['feo_melting', 'molten_feo'],
  ] as const)
    expect(CHEMICAL_REACTIONS[id]?.heatPerBatch).toBe(-liquidRules.get(liquid)!.fusion)
})

test('同一物质不同库存共用物性和相界，未知物质不会取得水的沸点', () => {
  for (const alias of ['water', 'steam', 'ice']) {
    expect(resolveSubstanceId(alias)).toBe('h2o')
    expect(getFluidPhasePoints(alias, 5)).toEqual(getFluidPhasePoints('h2o', 5))
  }
  for (const [item, fluid] of [
    ['iron_ingot', 'molten_iron'],
    ['feo', 'molten_feo'],
  ] as const) {
    expect(ITEMS[item].dHvap).toBe(FLUIDS[fluid].dHvap)
    expect(getSubstancePhasePoints(item, 7).meltC).toBeCloseTo(getFluidPhasePoints(fluid, 7).meltC, 6)
    expect(getSubstancePhasePoints(item, 7).boilC).toBeCloseTo(getFluidPhasePoints(fluid, 7).boilC, 6)
  }
  expect(getSubstancePhase('not_registered')).toBe('unknown')
  expect(getFluidPhasePoints('not_registered').boilC).toBeNaN()
  expect(getFluidPhasePoints('feso4').boilC).toBeNaN()
  expect(resolveSubstanceId('n2')).toBe('n2')
  expect(FLUIDS.n2.phaseLimit).toContain('单相')
  expect(getSubstancePhase('liquid_co2', 305, 75)).toBe('supercritical')
  expect(getSubstancePhase('co2', 220, 1)).toBe('gas')
})

test.each(['tank', 'pipe'] as const)('%s 按测试物性自动换相，潜热减半时同热量产汽翻倍', (type) => {
  function run(key: string) {
    const b = createBuilding(type, 0)
    b.fluids = { [key]: 1 }
    b.temp = 102
    exchangePhases(b, 1, 100)
    const vapor = b.fluids[key + '_g'] ?? b.held?.[key + '_g'] ?? 0
    if (vapor > 0) {
      expect(b.temp).toBeCloseTo(100)
      expect(b.fluids[key]! + vapor / liquidRules.get(key)!.slPerL).toBeCloseTo(1)
      b.temp = 90
      exchangePhases(b, 1, 100)
      expect(b.temp).toBeCloseTo(92)
      expect(b.fluids[key]).toBeCloseTo(1)
    }
    return vapor
  }
  const x = run('test_x')
  expect(x).toBeGreaterThan(0)
  expect(run('test_y')).toBeCloseTo(x * 2)
  expect(run('incomplete')).toBe(0)
  expect(FLUIDS.incomplete?.phaseLimit).toContain('潜热')
  const pipe = createBuilding('pipe', 0)
  expect(mixFluidMapInto(pipe, { incomplete: 1 }, 1, 300)).toBe(1)
  expect(isAqueous('test_x')).toBe(true)
  expect(isAqueous('test_x_g')).toBe(false)
})

test('三组分混液共同分压与冷凝，旧溶质不被当作水带走', () => {
  const tank = createBuilding('tank', 0)
  tank.fluids = { water: 1, test_x: 1, ch3oh: 1, feso4: 1 }
  tank.temp = 99
  exchangePhases(tank, 0.2, 2000)
  expect(tank.fluids.steam).toBeGreaterThan(0)
  expect(tank.fluids.test_x_g).toBeCloseTo(tank.fluids.steam!, 8)
  expect(tank.fluids.ch3oh_vapor).toBeGreaterThan(tank.fluids.steam!)
  expect(tank.fluids.feso4).toBe(1)
  tank.temp = 25
  exchangePhases(tank, 2, 2000)
  expect(getFluidTotal(tank.fluids)).toBeCloseTo(4)
})

test('冲突库存和不可解析的溶剂在编译目录时被拒绝', () => {
  expect(() => compileFluids({ bad: { ...SUBSTANCES.n2, gamma: 0.8 } }, {})).toThrow(/物性/)
  expect(() => compileFluids({ bad: { ...SUBSTANCES.h2o, boilK: NaN } }, {})).toThrow(/相界/)
  expect(() => compileFluids({ a: SUBSTANCES.h2o, b: SUBSTANCES.h2o }, {})).toThrow(/冲突/)
  expect(() =>
    compileFluids(
      {},
      { salt: { name: '盐水', formula: 'NaCl', solvent: 'none', density: 1.1, color: '', darkColor: '' } },
    ),
  ).toThrow(/溶液/)
})
