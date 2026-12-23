import { expect, test } from 'vitest'
import { setAirStock } from '@/simulation/environment/air'
import { stepPorts } from '@/simulation/space/ports'
import { stepSpatialHeat } from '@/simulation/space/thermal'
import { injectWater } from './z-helpers'
import { sampleLiquid, takeLiquid } from '@/simulation/space/matter'
import { shell, type Edit } from '@/world/space/edit'
import { DOWN, panelAt, liquidAt } from '@/world/space/geometry'
import {
  measureLab,
  at,
  boilerLab,
  bottom,
  build,
  lab,
  outlet,
  place,
  run,
  settle,
  sumWater,
  tankLab,
} from './z-helpers'

test('C5 将排汽口改到液面以下，只能排水，不能透过水封抽汽', () => {
  const g = boilerLab(0, false),
    s = g.world.space
  const low = { ...outlet, cell: at(), height: 0.2 }
  build(g, [low])
  injectWater(g, at(), 480, 25, 10)
  setAirStock(g, at(), { steam: 700, n2: 300 }, 130)
  const pipe = place(g, 1, 0, 0, 'pipe')
  stepPorts(g, 1 / 30)
  expect(panelAt(s, at(), 1)?.medium).toBe('liquid')
  expect(pipe.type === 'pipe' && pipe.fluids.water).toBeGreaterThan(0)
  expect(s.ledger.steamOut).toBe(0)
  expect(s.ledger.pipeOut + liquidAt(s, at())).toBeCloseTo(480)
})

test('C6 等温热源、等初温下对照接触面积、板厚和材料', () => {
  function warm(material: 'insulated' | 'copper', count: number, thickness = 1) {
    const g = lab()
    build(g, [
      ...shell(at(), 2, 1, 1, 'insulated'),
      { action: 'dig', cell: at(0, 0, -1) },
      { action: 'dig', cell: at(1, 0, -1) },
    ])
    const a = place(g, 0, 0, -1, 'smelter'),
      b = place(g, 1, 0, -1, 'smelter')
    if (a.type !== 'smelter' || b.type !== 'smelter') throw Error('热源')
    for (let i = 0; i < 2; i++) injectWater(g, at(i), 30, 25, 10)
    for (let i = 0; i < count; i++) build(g, [{ ...bottom, cell: at(i), material, thickness }])
    for (let i = 1; i <= 600; i++) {
      a.chamberTemp = b.chamberTemp = 350
      stepSpatialHeat(g, 1 / 30)
      const s = g.world.space
      if ((s.liquids.get(at())!.layers[0]!.temp + s.liquids.get(at(1))!.layers[0]!.temp) * 0.5 >= 50)
        return i / 30
    }
    return Infinity
  }
  const double = warm('copper', 2)
  const single = warm('copper', 1),
    thick = warm('copper', 2, 2)
  measureLab('C6', { double, single, thick })
  expect(double).toBeGreaterThan(1)
  expect(double).toBeLessThan(single)
  expect(double).toBeLessThan(thick)
  expect(warm('insulated', 2)).toBe(Infinity)
})

test('C6 同一个 B 储罐，保留 66 面外壳，改底板、加热源和气口即可供汽', { timeout: 180000 }, () => {
  const g = tankLab(),
    s = g.world.space
  // Meter off most of the cold charge so this test exercises the same
  // vessel without spending thousands of ticks heating 18 tonnes of water.
  let collected = 0
  const edits: Edit[] = []
  for (const [id, w] of s.liquids) {
    collected += takeLiquid(g, id, sampleLiquid(s, id)!, Math.max(0, w.liters - (id < at(0, 0, 1) ? 9 : 0)))
  }
  expect(collected + sumWater(g)).toBeCloseTo(18000, 5)
  expect(sumWater(g)).toBeCloseTo(81, 4)
  for (let x = -1; x <= 3; x++)
    for (let y = 0; y <= 3; y++) {
      edits.push({ action: 'dig', cell: at(x, y, -1) })
      if (x >= 0 && x < 3 && y < 3) edits.push({ ...bottom, cell: at(x, y) })
    }
  edits.push({ ...outlet, cell: at(2, 1, 3), opening: 1 })
  build(g, edits)
  expect(s.panels.size).toBe(66)
  settle(g, 8)
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) place(g, x, y, -1, 'smelter')
  for (let x = -1; x <= 3; x++)
    for (let y = 0; y <= 3; y++)
      if (x < 0 || x > 2 || y === 3) place(g, x, y, -1, x === 1 ? 'terminal' : 'solar')
  place(g, 3, 1, 3, 'vent')
  run(g, 36)
  measureLab('C6-tank', {
    heat: s.ledger.heatIn,
    vaporized: s.ledger.vaporized,
    delivered: s.ledger.steamOut,
  })
  expect(s.ledger.heatIn).toBeGreaterThan(1e6)
  expect(s.ledger.vaporized).toBeGreaterThan(0.5)
  expect(s.ledger.steamOut).toBeGreaterThan(100)
  expect(panelAt(s, at(), DOWN)?.heat).toBeGreaterThan(0)
})

test('C6 缩小并改变空腔横截面，热源和气口仍按接触面工作', { timeout: 120000 }, () => {
  const g = boilerLab()
  // Add a one-cell side bay to the middle storey. Its underside is dry
  // while its neighbouring wall carries the original outlet platform.
  const bay = shell(at(0, -1, 1), 1, 1, 1, 'insulated').filter((p) => p.dir !== 2)
  build(g, [...bay, { action: 'remove', cell: at(0, 0, 1), dir: 0 }])
  run(g, 48)
  measureLab('C6-side', { delivered: g.world.space.ledger.steamOut })
  expect(g.world.space.ledger.steamOut).toBeGreaterThan(250)
})
