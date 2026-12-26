import './mat-fixtures'
import { metricSite } from '../../scripts/metric-sites'
import { METRIC } from '@/data/scale'
import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import type { GameState } from '@/core/types/game'
import { liquidRules } from '@/data/phase'
import { readAir, setAirStock, airStock } from '@/simulation/environment/air'
import { addMoles, spatialBalance } from '@/simulation/fluid/balance'
import { exchangePhases } from '@/simulation/fluid/phaseChange'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import { salts } from '@/simulation/fluid/solids'
import { availableSolvent } from '@/simulation/fluid/solutions'
import { injectLiquid } from '@/simulation/space/liquid'
import { phaseContact, condense } from '@/simulation/space/phase'
import { stepPorts, drainAt } from '@/simulation/space/ports'
import { dissolveSolids, dissolveGas } from '@/simulation/space/solutions'
import { shell } from '@/world/space/edit'
import { gasVolume, panelAt, UP, buildingAt } from '@/world/space/geometry'
import { setBuildingAt } from '@/world/grid'
import { checkpoint } from './experiment'
import { lab, build, at, measureLab } from './z-helpers'

const cell = at(),
  cold = at(2)
const solution = (g: GameState) => g.world.space.liquids.get(cell)!.layers[0]!
const dry = (g: GameState, key: string) => g.world.space.deposits.get(cell)?.amounts[key] ?? 0

// External thermostat, inert sweep gas and a separate cold trap. Every
// transferred parcel must come out of the real spatial phase solver.
function removeSolvent(g: GameState, liters: number) {
  let left = liters
  const wall = panelAt(g.world.space, cold, UP)!
  const ratio = liquidRules.get('water')!.slPerL
  for (let i = 0; i < 3000 && left > 1e-9; i++) {
    solution(g).temp = 120
    setAirStock(g, cell, { n2: 450 }, 120)
    phaseContact(g, cell, Math.min(1 / 60, left / (g.world.space.scale === METRIC ? 12 : 8)))
    dissolveSolids(g, cell)
    const vapor = airStock(readAir(g, cell))
    expect(Object.keys(vapor).sort()).toEqual(['n2', 'steam'])
    const batch = vapor.steam!
    const stock = airStock(readAir(g, cold))
    stock.steam = (stock.steam ?? 0) + batch
    setAirStock(g, cold, stock, 120)
    setAirStock(g, cell, { n2: 450 }, 120)
    wall.temp = 5
    condense(g, readAir(g, cold), wall, 1e6, wall.temp, 10, 0.5)
    left -= batch / ratio
  }
  expect(left).toBeCloseTo(0, 7)
  const collected = g.world.space.liquids.get(cold)!.layers[0]!.fluids
  expect(Object.keys(collected)).toEqual(['water'])
  expect(collected.water! + airStock(readAir(g, cold)).steam! / ratio).toBeCloseTo(liters, 7)
}

for (const [key, limit, testId] of [
  ['brine', 0.2, 'M6.1'],
  ['feso4', 0.25 / 0.9, 'M6.2'],
] as const)
  test.each([true, false])(
    testId + ' ' + key + ' 10 kg 溶剂、1.5 kg 盐，蒸出 5 kg 纯溶剂、析晶并复溶 · 米制 %s',
    async (metric) => {
      const g = metric ? metricSite() : lab()
      build(g, [...shell(cell, 1, 1, 1), ...shell(cold, 1, 1, 1)])
      setAirStock(g, cold, {}, 5)
      expect(injectLiquid(g, cell, { [key]: 6, water: 4.6 }, 25, 5)).toBeCloseTo(10.6)
      const salt = salts.get(key)!
      const before = spatialBalance(g, [cell, cold])
      removeSolvent(g, 5)
      measureLab(testId + '-' + key, {
        dry: dry(g, key) * salt.kg,
        dissolved: solution(g).fluids[key]! * salt.kg,
      })
      for (const copy of await checkpoint(g)) {
        const f = solution(copy).fluids
        expect(availableSolvent(f, 'water')).toBeCloseTo(5, 6)
        expect(f[key]! * salt.kg).toBeCloseTo(limit * 5, 6)
        expect(dry(copy, key) * salt.kg).toBeCloseTo(1.5 - limit * 5, 6)
        const current = spatialBalance(copy, [cell, cold])
        expect(current.moles.h2o).toBeCloseTo(before.moles.h2o!, 6)
        const solute = key === 'brine' ? 'salt' : key
        expect(current.moles[solute]).toBeCloseTo(before.moles[solute]!, 6)
        expect(injectLiquid(copy, cell, { water: 5 }, 25, 4)).toBe(5)
        dissolveSolids(copy, cell)
        expect(dry(copy, key)).toBeCloseTo(0, 8)
        expect(solution(copy).fluids[key]!).toBeCloseTo(6, 7)
        expect(availableSolvent(solution(copy).fluids, 'water')).toBeCloseTo(10, 6)
      }
    },
  )

test.each([true, false])(
  'A10 M6.2 升压吸收、密闭平衡、出气口减压逸出，气量和吸收热只结算一次 · 米制 %s',
  async (metric) => {
    const factor = metric ? 2.25 : 1
    const g = metric ? metricSite() : lab(),
      s = g.world.space
    build(g, [
      ...shell(cell, 1, 1, 1),
      { action: 'panel', cell, dir: 1, material: 'iron', height: 0.9, fitting: 'outlet' },
    ])
    const pipe = createBuilding('hp_pipe', 1)
    setBuildingAt(g, 15, 20, pipe)
    injectLiquid(g, cell, { water: 600 * factor }, 25, 8)
    setAirStock(g, cell, { co2: 1600 * factor }, 25)
    const initial = spatialBalance(g, [cell])
    for (let i = 0; i < 600; i++) dissolveGas(g, cell, cell, solution(g), 1 / 3)
    const absorbed = solution(g).fluids.carbonated_water! * 4
    expect(absorbed).toBeGreaterThan(700 * factor)
    expect(readAir(g, cell).amountSL + absorbed).toBeCloseTo(1600 * factor, 6)
    expect(spatialBalance(g, [cell]).heat).toBeCloseTo(initial.heat, 5)
    dissolveGas(g, cell, cell, solution(g), 1)
    expect(solution(g).fluids.carbonated_water! * 4).toBeCloseTo(absorbed, 5)
    stepPorts(g, 1)
    expect(pipe.fluids.co2).toBeGreaterThan(0)
    expect(s.materials.out.co2).toBeCloseTo(pipe.fluids.co2!, 7)
    for (const copy of await checkpoint(g)) {
      const p = buildingAt(copy.world, at(1))
      if (p?.type !== 'hp_pipe') throw Error('未保存出口')
      for (let i = 0; i < 300; i++) dissolveGas(copy, cell, cell, solution(copy), 1 / 3)
      measureLab('M6.2-gas', {
        absorbed,
        after: solution(copy).fluids.carbonated_water! * 4,
        out: p.fluids.co2,
      })
      expect(solution(copy).fluids.carbonated_water! * 4).toBeLessThan(absorbed)
      expect(addMoles(spatialBalance(copy, [cell]).moles, p.fluids).co2).toBeCloseTo(initial.moles.co2!, 6)
    }
  },
)

test('M6.3 变浓度混输、管道排入自由池、分路至旧设备，双格式恢复不重置浓度', async () => {
  const g = lab()
  build(g, [
    ...shell(cell, 1, 1, 1),
    { action: 'panel', cell, dir: 1, material: 'iron', fitting: 'outlet', height: 0 },
  ])
  const inlet = createBuilding('pipe', 0)
  const tank = createBuilding('tank', 1)
  setBuildingAt(g, 14, 20, inlet)
  setBuildingAt(g, 15, 20, tank)
  expect(mixFluidMapInto(inlet, { feso4: 6, water: 4 }, 10, 25)).toBe(10)
  expect(mixFluidMapInto(inlet, { feso4: 1, water: 9 }, 10, 25)).toBe(10)
  expect(drainAt(g, cell)).toContain('已排出')
  setAirStock(g, cell, { n2: 1600 }, 25)
  stepPorts(g, 0.1)
  expect(tank.fluids.feso4).toBeCloseTo(2.8, 6)
  for (const copy of await checkpoint(g)) {
    const b = buildingAt(copy.world, at(1))
    if (b?.type !== 'tank') throw Error('容器未恢复')
    exchangePhases(b, 0.1, 1000)
    const f = solution(copy).fluids
    expect(f.feso4! / f.water!).toBeCloseTo(7 / 13, 7)
    expect(f.feso4! + b.fluids.feso4!).toBeCloseTo(7, 7)
    expect(f.water! + b.fluids.water!).toBeCloseTo(13, 7)
    expect(dry(copy, 'feso4')).toBe(0)
  }
})

test('M6.3 蒸干后留下全部干盐，无气隙时不虚构气相，满格析晶不超容', () => {
  const g = lab()
  build(g, [...shell(cell, 1, 1, 1), ...shell(cold, 1, 1, 1)])
  setAirStock(g, cold, {}, 5)
  setAirStock(g, cell, {}, 25)
  injectLiquid(g, cell, { brine: 2 }, 25, 3)
  removeSolvent(g, 1.8)
  expect(dry(g, 'brine')).toBeCloseTo(2, 6)
  expect(g.world.space.liquids.get(cell)?.liters ?? 0).toBeLessThan(1e-8)
  const full = lab()
  build(full, shell(cell, 1, 1, 1))
  setAirStock(full, cell, {}, 25)
  injectLiquid(full, cell, { carbonated_water: 200, feso4: 800 }, 0, 4)
  expect(gasVolume(full.world, cell)).toBe(0)
  const before = spatialBalance(full, [cell])
  dissolveSolids(full, cell)
  phaseContact(full, cell, 1)
  expect(dry(full, 'feso4')).toBeGreaterThan(0)
  expect(gasVolume(full.world, cell)).toBeLessThan(1e-8)
  expect(solution(full).fluids.carbonated_water).toBe(200)
  expect(readAir(full, cell).amountSL).toBe(0)
  const after = spatialBalance(full, [cell])
  for (const key in before.moles) expect(after.moles[key]).toBeCloseTo(before.moles[key]!, 6)
  expect(after.heat).toBeCloseTo(before.heat, 6)
})
