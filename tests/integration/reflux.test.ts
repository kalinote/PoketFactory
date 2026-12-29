import { expect, test } from 'vitest'
import { panel, column, tick, H, T, V, C, observe, train } from '../../scripts/column'
import { setAirStock, readAir } from '@/simulation/environment/air'
import { molesPerUnit, addMoles, spatialBalance } from '@/simulation/fluid/balance'
import { startProcess, results, sum } from '@/simulation/space/process'
import { liquidAt, adjacent, panelAt, DOWN, UP, gasVolume, faceKey } from '@/world/space/geometry'
import { build, at } from '../../scripts/z-labs'
import { drySite } from '../../scripts/metric-sites'
import { shell } from '@/world/space/edit'
import { addLiquid } from '@/simulation/space/matter'

function batch(r: number, bypass = 0, hz = 30, reverse = false) {
  const g = column(r, bypass),
    s = g.world.space
  if (reverse) s.panels = new Map([...s.panels].reverse())
  const m = observe(g)
  const initial = spatialBalance(g, train)
  const faces = Array.from(s.panels.values()).map((p) => ({
    p,
    inside: train.includes(p.cell),
    outside: train.includes(adjacent(s, p.cell, p.dir)),
  }))
  let flux = 0,
    gross = 0
  const sample = () => ({
    time: s.elapsed,
    ...results(m, 'ch3oh'),
    first: m.first,
    hot: m.heating,
    cold: m.cooling,
    sections: [H, T, V, C].map((id) => [liquidAt(s, id), readAir(g, id).pressure]),
  })
  let early, matched
  for (let i = 0; i < 500 * hz && !m.reached; i++) {
    tick(g, 1 / hz)
    for (const { p, inside, outside } of faces) {
      const q = ((inside ? (p.heat ?? 0) : 0) + (outside ? (p.otherHeat ?? 0) : 0)) / hz
      flux += q
      gross += Math.abs(q)
    }
    if (!early && sum(m.collected) >= 125) early = sample()
    if (i === 200 * hz - 1) matched = sample()
  }
  const final = sample()
  if (process.env.Z_METRICS) console.log('P4-B', r, bypass, hz, JSON.stringify({ early, matched, final }))
  expect(m.reached).toBeDefined()
  expect(early!.purity).toBeGreaterThan(0.3)
  const residue = addMoles({}, s.liquids.get(H)!.layers[0]!.fluids)
  expect(residue.ch3oh! / sum(residue)).toBeLessThan(0.3)
  const end = spatialBalance(g, train)
  for (const k of Object.keys(initial.moles)) expect(end.moles[k]!).toBeCloseTo(initial.moles[k]!, 4)
  const err = Math.abs(end.heat - initial.heat - flux) / gross
  if (process.env.Z_METRICS) console.log('energy fraction', err)
  expect(err).toBeLessThan(0.001)
  return { final, matched: matched! }
}
for (const n of [1, 2, 3])
  test('P4-B 固定批次等采出量、等时与旁路 #' + n, { timeout: 300000 }, () => {
    const closed = batch(0, 0, 30, n === 2)
    const wet = batch(0.012, 0, 30, n === 2)
    expect(closed.final.back).toBe(0)
    expect(wet.final.back).toBeGreaterThan(0)
    expect(wet.final.purity! - closed.final.purity!).toBeGreaterThanOrEqual(0.03)
    expect(wet.matched.out).toBeLessThan(closed.matched.out)
    expect(wet.final.unitHeat!).toBeGreaterThan(closed.final.unitHeat!)
    if (n === 1) expect(batch(0.012, 1).final.purity!).toBeLessThan(wet.final.purity!)
    if (n === 3) {
      const faster = batch(0.012, 0, 60)
      expect(Math.abs(faster.final.first! - wet.final.first!)).toBeLessThanOrEqual(1 / 30 + 1e-8)
      expect(Math.abs(faster.final.purity! - wet.final.purity!)).toBeLessThan(0.005)
      for (const [i, [liters]] of faster.final.sections.entries())
        expect(Math.abs(liters! - wet.final.sections[i]![0]!) / 2250).toBeLessThan(0.02)
    }
  })

test.each([1, 2])('P4-A 直通与增加空层 · 冷端 Z%d', { timeout: 90000 }, (z) => {
  const g = drySite(),
    s = g.world.space
  const top = at(0, 0, z),
    receiver = at(1, 0, z - 1),
    shaft = at(1, 0, z)
  build(g, [
    ...shell(H, 1, 1, z, 'insulated'),
    ...shell(top, 1, 1, 1, 'insulated'),
    ...shell(receiver, 1, 1, 2, 'insulated'),
    panel(top, DOWN, 'riser', 1, 0.2),
    panel(top, 1, 'spill', 0.05),
    { ...panel(top, UP, 'wall'), material: 'copper' },
    { ...panel(H, DOWN, 'wall'), material: 'copper' },
  ])
  addLiquid(s, H, { ch3oh: 300 / molesPerUnit('ch3oh'), water: 700 / molesPerUnit('water') }, 90)
  for (const id of new Set([H, T, top, receiver, shaft]))
    setAirStock(g, id, { n2: 0.08 * gasVolume(g.world, id) }, 60)
  const m = startProcess(g, top, faceKey(s, top, 1), undefined, 50)!
  for (let i = 0; i < 6000 && !m.reached; i++) {
    panelAt(s, H, DOWN)!.temp = 130
    panelAt(s, top, UP)!.temp = 10
    tick(g, 1 / 30, false, 0)
  }
  const x = results(m, 'ch3oh')
  if (process.env.Z_METRICS) console.log('P4-A', z, x.purity, m.reached)
  expect(m.reached).toBeDefined()
  expect(x.purity).toBeGreaterThan(0.3)
  const residue = addMoles({}, s.liquids.get(H)!.layers[0]!.fluids)
  expect(residue.ch3oh! / sum(residue)).toBeLessThan(0.3)
})
