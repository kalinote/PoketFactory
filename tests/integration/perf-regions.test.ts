import { expect, test } from 'vitest'
import { drySite } from '../../scripts/metric-sites'
import { at, build } from '../../scripts/z-labs'
import { shell } from '@/world/space/edit'
import { adjacent, faceKey, panelAt, UP } from '@/world/space/geometry'
import { addLiquid } from '@/simulation/space/matter'
import { restingFloors, restingLiquids, pressureFaces } from '@/simulation/space/regions'
import { stepLiquids } from '@/simulation/space/liquid'
import { stepSpatialHeat } from '@/simulation/space/thermal'
import { setAirStock } from '@/simulation/environment/air'
import { stepEnvironmentTemperature } from '@/simulation/environment/temperature'
import { heatLinks } from '@/simulation/space/contacts'
import { plateConductance } from '@/data/structure'

const dt = 1 / 30
for (const [name, x, z] of [
  ['inside', -2, 0],
  ['across', 1, 0],
  ['upper', 1, 1],
] as const)
  test('stable chamber and same-tick wake ' + name, () => {
    const g = drySite(),
      w = g.world,
      s = w.space
    const a = at(x, 0, z),
      b = at(x + 1, 0, z)
    if (z)
      build(
        g,
        shell(at(x), 2, 1, 1).filter((p) => p.dir !== UP),
      )
    build(g, shell(a, 2, 1, 2))
    for (const id of [a, b]) addLiquid(s, id, { water: 1000 }, 25)
    const prior = new Map<number, number>()
    function classify() {
      const floors = restingFloors(w, dt, prior)
      return restingLiquids(w, dt, prior, floors)!
    }
    const quiet = classify()
    expect([...quiet.still].sort()).toEqual([a, b].sort())
    expect(quiet.gas.size).toBe(2)
    prior.set(faceKey(s, a, 1), 0.1)
    expect(classify().still.size).toBe(0)
    prior.clear()
    // Gas pressure relaxation, liquid mixing and advection have distinct
    // inputs. Neither a new component nor a new pressure gradient is ignored.
    setAirStock(g, a, { n2: 850, co2: 0.02 }, 38)
    expect(classify().gas.size).toBe(0)
    addLiquid(s, a, { water: 500 }, 25)
    expect(classify().still.size).toBe(0)
    stepLiquids(g, dt)
    expect(s.flows.has(a)).toBe(true)
    expect(s.liquids.get(b)!.liters).toBeGreaterThan(1000)
    const p = panelAt(s, a, UP) ?? panelAt(s, a, 0)!
    const old = heatLinks(s).find((v) => v.p === p)!
    const k = old.k
    p.thickness *= 2
    p.temp = 55
    stepSpatialHeat(g, dt)
    expect(old.k).not.toBe(k)
    expect(old.k).toBe(plateConductance(s.scale, p))
    const before = heatLinks(s)
    build(g, [{ action: 'remove', cell: a, dir: 0 }])
    expect(heatLinks(s)).not.toBe(before)
    expect(classify().floor.has(a)).toBe(false)
  })
test('pressure faces have one owner and are rebuilt on order and boundary changes', () => {
  const s = drySite().world.space
  const a = at(1),
    b = adjacent(s, a, 1)
  const edges = pressureFaces(s, new Set([a, b]))
  expect(edges.filter((e) => (e.id === a && e.other === b) || (e.id === b && e.other === a))).toHaveLength(1)
  expect(pressureFaces(s, new Set([a, b]))).toBe(edges)
  expect(pressureFaces(s, new Set([b, a]))).not.toBe(edges)
  expect(pressureFaces(s, new Set([b])).some((e) => e.id === b && e.other === a)).toBe(true)
})
test('heat crosses a sleeping tile boundary exactly once and wind direction resets', () => {
  const g = drySite(),
    w = g.world
  for (const row of w.envTempGrid) row.fill(25)
  w.envTempGrid[15]![15] = 125
  w.envWindDir[40]![40] = 1
  stepEnvironmentTemperature(g, dt)
  const a = w.envTempGrid[15]![16]!
  expect(a).toBeGreaterThan(25)
  expect(a).toBe(w.envTempGrid[16]![15]!)
  expect(a).toBe(w.envTempGrid[14]![15]!)
  expect(a).toBe(w.envTempGrid[15]![14]!)
  expect(w.envTempGrid[16]![16]).toBe(25)
  expect(w.envWindDir[40]![40]).toBe(-1)
})
