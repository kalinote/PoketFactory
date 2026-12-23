import { expect, test, vi } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { shell } from '@/world/space/edit'
import { gasVolume } from '@/world/space/geometry'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { spatialBalance } from '@/simulation/fluid/balance'
import { exchangePhases } from '@/simulation/fluid/phaseChange'
import { exchangeSolutes } from '@/simulation/fluid/separation'
import { salts } from '@/simulation/fluid/solids'
import { addSolid, exchangeSolids } from '@/simulation/space/fusion'
import { dissolveGas, dissolveSolids } from '@/simulation/space/solutions'
import { injectLiquid } from '@/simulation/space/liquid'
import { at, lab, build, measureLab } from './z-helpers'

// Two copies of the same physical record, with the names and registration
// order deliberately opposed. No species is allowed first pick of a budget.
vi.mock('@/data/species', async (original) => {
  const data = await original<typeof import('@/data/species')>()
  const form = (key: string) => ({
    ...data.SUBSTANCES.h2o,
    miscible: 'competition',
    gas: undefined,
    liquid: { key, defaultTemp: 25 },
    meltSlope: undefined,
    legacyBoilRule: undefined,
  })
  const dissolved = (key: string) => ({
    key,
    name: key,
    formula: key,
    solvent: 'water',
    color: '#8ac',
    darkColor: '#024',
    density: 1.15,
  })
  const salt = (key: string, density = 2.5) => ({
    ...data.SUBSTANCES.pbso4,
    molarMass: 100,
    density: { solid: density, liquid: 0 },
    cp: { solid: 70, liquid: 0, gas: 0 },
    dissolved: {
      ...dissolved(key),
      precipitation: { solventL: 0.9, molarMass: 100, heat: 15, solubility: [[0, 0.2]] },
    },
  })
  const gas = (key: string) => ({
    ...data.SUBSTANCES.n2,
    gas: { key, defaultTemp: 25 },
    dissolved: {
      ...dissolved(key + '_aq'),
      density: 1.005,
      absorption: { gas: key, slPerL: 4, affinity: 5, tempScale: 25, rate: 0.5, heat: 4 },
    },
  })
  return {
    ...data,
    SUBSTANCES: {
      ...data.SUBSTANCES,
      z_liq: form('z_liq'),
      a_liq: form('a_liq'),
      z_salt: salt('z_brine'),
      a_salt: salt('a_brine'),
      light_salt: salt('light_brine', 1.25),
      z_gas: gas('z_gas'),
      a_gas: gas('a_gas'),
    },
  }
})

const id = at()
function closed() {
  const g = lab()
  build(g, shell(id, 1, 1, 1))
  return g
}
function balance(before: ReturnType<typeof spatialBalance>, after: ReturnType<typeof spatialBalance>) {
  expect(after.heat).toBeCloseTo(before.heat, 5)
  for (const [key, n] of Object.entries(before.moles)) expect(after.moles[key]).toBeCloseTo(n, 8)
}

test('M5.3 同熔点组分按库存比例共享液层显热和沉积物的复熔热量', () => {
  const g = closed(),
    s = g.world.space
  injectLiquid(g, id, { z_liq: 30, a_liq: 10 }, -1, 5)
  const before = spatialBalance(g, [id])
  exchangeSolids(g, id, 1)
  const bed = s.deposits.get(id)!
  expect(bed.amounts.a_liq).toBeGreaterThan(0)
  expect(bed.amounts.z_liq).toBeCloseTo(3 * bed.amounts.a_liq!, 9)
  balance(before, spatialBalance(g, [id]))
  bed.temp = 1
  const initial = spatialBalance(g, [id])
  exchangeSolids(g, id, 1)
  const rest = s.deposits.get(id)!
  expect(rest.liters).toBeLessThan(bed.liters)
  expect(rest.amounts.z_liq).toBeCloseTo(3 * rest.amounts.a_liq!, 9)
  balance(initial, spatialBalance(g, [id]))
  measureLab('M5.shared', {
    a: bed.amounts.a_liq,
    z: bed.amounts.z_liq,
    aLeft: rest.amounts.a_liq,
    zLeft: rest.amounts.z_liq,
  })
})

test('M5.3 旧容器不按注册顺序分配有限冷量', () => {
  const b = createBuilding('tank', 0)
  b.fluids = { a_liq: 10, z_liq: 30 }
  b.temp = -1
  exchangePhases(b, 1, 100)
  expect(b.frozen?.a_liq).toBeGreaterThan(0)
  expect(b.frozen?.z_liq).toBeCloseTo(3 * b.frozen!.a_liq!, 9)
})

test('M6.2 两种气体竞争有限的游离溶剂，空间和设备两侧均分', () => {
  const g = closed()
  injectLiquid(g, id, { water: 10 }, 25, 5)
  const stock = { a_gas: 1200, z_gas: 1200 }
  setAirStock(g, id, stock, 25)
  const l = g.world.space.liquids.get(id)!.layers[0]!
  const before = spatialBalance(g, [id])
  const next = dissolveGas(g, id, id, l, 60)
  expect(next.fluids.z_gas_aq).toBeCloseTo(5, 8)
  expect(next.fluids.a_gas_aq).toBeCloseTo(5, 8)
  expect(readAir(g, id).amountSL).toBeCloseTo(2360, 8)
  balance(before, spatialBalance(g, [id]))
  const b = createBuilding('tank', 0)
  b._capL = 1000
  b.temp = 25
  b.fluids = { water: 10, ...stock }
  exchangeSolutes(b, 60, 10000, 1)
  expect(b.fluids.z_gas_aq).toBeCloseTo(5, 8)
  expect(b.fluids.a_gas_aq).toBeCloseTo(5, 8)
  measureLab('M6.sharedGas', {
    a: next.fluids.a_gas_aq,
    z: next.fluids.z_gas_aq,
    air: readAir(g, id).amountSL,
  })
})

test('M6.3 两种盐竞争游离溶剂，分别按总溶剂检查浓度，余盐仍在格内', () => {
  const g = closed(),
    s = g.world.space
  injectLiquid(g, id, { water: 1 }, 25, 5)
  for (const key of ['z_brine', 'a_brine']) addSolid(s, id, key, 5, 10)
  const before = spatialBalance(g, [id])
  for (let i = 0; i < 4; i++) dissolveSolids(g, id)
  const l = s.liquids.get(id)!.layers[0]!
  expect(l.fluids.a_brine).toBeCloseTo(0.5 / 0.9, 8)
  expect(l.fluids.z_brine).toBeCloseTo(0.5 / 0.9, 8)
  balance(before, spatialBalance(g, [id]))
  const b = createBuilding('tank', 0)
  b.temp = 25
  b.fluids = { water: 1 }
  b.frozen = { z_brine: 5, a_brine: 5 }
  exchangePhases(b, 1, 1000)
  expect(b.fluids.a_brine).toBeCloseTo(0.5 / 0.9, 8)
  expect(b.fluids.z_brine).toBeCloseTo(0.5 / 0.9, 8)
  measureLab('M6.sharedSalt', { a: l.fluids.a_brine, z: l.fluids.z_brine })
})

test('M6.3 结晶密度、热容来自新物质本身，体积受限时保留原液', () => {
  const g = closed(),
    s = g.world.space
  const spec = salts.get('light_brine')!
  expect(spec.solidRatio).toBeCloseTo(0.25 / 1.25, 9)
  expect(spec.solidCp).toBeCloseTo((150 * 0.25 * 70) / 100, 8)
  setAirStock(g, id, {}, 25)
  injectLiquid(g, id, { light_brine: 1000 }, 25, 5)
  dissolveSolids(g, id)
  expect(s.deposits.size).toBe(0)
  expect(gasVolume(g.world, id)).toBe(0)
  const g2 = closed()
  injectLiquid(g2, id, { light_brine: 100 }, 25, 5)
  const before = spatialBalance(g2, [id])
  dissolveSolids(g2, id)
  const bed = g2.world.space.deposits.get(id)!
  expect(bed.liters).toBeCloseTo((25 - 90 * 0.2) / 1.25, 8)
  expect(gasVolume(g2.world, id)).toBeCloseTo(900 - bed.liters / 2, 8)
  balance(before, spatialBalance(g2, [id]))
})
