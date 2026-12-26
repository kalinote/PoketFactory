import { expect, test } from 'vitest'
import { drySite } from '../../scripts/metric-sites'
import { at, build, feed, settle, pool, sumWater, measureLab, injectWater } from './z-helpers'
import { shell, type FaceEdit } from '@/world/space/edit'
import { heightOf, liquidAt, UP, gasVolume, panelAt, depositAt } from '@/world/space/geometry'
import { clearance, gasLink, slot, traceRegion } from '@/world/space/links'
import { faceAreaM2, depthM } from '@/data/scale'
import { surface } from '@/simulation/space/liquid'
import { readAir, setAirStock, withdrawAir } from '@/simulation/environment/air'
import { injectSolid } from '@/simulation/space/fusion'

test('A2 缺角双池 · 每池 22,500 L，拆开底墙，等深且上层无残膜', { timeout: 120000 }, () => {
  const g = drySite(),
    s = g.world.space
  build(
    g,
    [...pool(), ...pool(3)].map((cell) => ({ action: 'dig', cell })),
  )
  build(
    g,
    [-2, -1].map((z) => ({ action: 'panel', cell: at(2, 0, z), dir: 1, material: 'iron', fitting: 'wall' })),
  )
  feed(g, at(1, 1), 16875, 900)
  settle(g, 40)
  for (const id of pool().filter((id) => heightOf(id) === -2))
    expect(Math.abs(surface(g, id).depth - 1.5)).toBeLessThan(0.01)
  expect(sumWater(g, pool())).toBeCloseTo(16875, 4)
  expect(sumWater(g, pool(3))).toBe(0)
  build(g, [{ action: 'remove', cell: at(2, 0, -2), dir: 1 }])
  settle(g, 105)
  expect(sumWater(g)).toBeCloseTo(16875, 4)
  for (const dx of [0, 3]) {
    expect(Math.abs(sumWater(g, pool(dx)) - 8437.5)).toBeLessThan(22.5)
    for (const id of pool(dx)) {
      const depth = liquidAt(s, id) / 2250
      if (heightOf(id) === -1) expect(depth).toBeLessThan(1e-7)
      else expect(Math.abs(depth - 0.75)).toBeLessThan(0.01)
    }
  }
  measureLab('UNIT-A2', { left: sumWater(g, pool()), right: sumWater(g, pool(3)) })
})

test('A3 66 面储罐 · 81 m³，等温压缩、静水增压及顶阀泄压', { timeout: 180000 }, () => {
  const g = drySite(),
    w = g.world,
    s = w.space,
    top = at(1, 1, 3)
  const vent: FaceEdit = {
    action: 'panel',
    cell: top,
    dir: UP,
    material: 'iron',
    fitting: 'valve',
    opening: 0,
  }
  build(g, [...shell(at(), 3, 3, 4), vent])
  const { cells, capacity, escape } = traceRegion(w, at())
  expect(escape).toBeNull()
  expect(capacity).toBe(81000)
  expect(s.panels.size).toBe(66)
  expect([...s.panels.values()].reduce((n, p) => n + faceAreaM2(p.dir), 0)).toBe(112.5)
  const gas = () => cells.reduce((n, id) => n + readAir(g, id).amountSL, 0)
  expect(gas()).toBeCloseTo(81000, 6)
  feed(g, at(), 40500, 675)
  settle(g, 70)
  const abs = readAir(g, top).pressure
  const column = surface(g, at()).head - abs
  expect(Math.abs(abs - 2.0265)).toBeLessThan(0.01)
  expect(Math.abs(column - 0.1962)).toBeLessThan(0.01)
  expect(gas()).toBeCloseTo(81000, 3)
  expect(sumWater(g, cells)).toBeCloseTo(40500, 4)
  build(g, [{ ...vent, opening: 1 }])
  settle(g, 135)
  const after = readAir(g, top).pressure
  expect(Math.abs(after - 1.01325)).toBeLessThan(0.02)
  expect(sumWater(g, cells)).toBeCloseTo(40500, 4)
  const total = (m: Record<string, number>) => Object.values(m).reduce((n, x) => n + x, 0)
  const exported = total(w.atmosphere.exported) - total(w.atmosphere.imported)
  expect(exported).toBeGreaterThan(39000)
  measureLab('UNIT-A3', { abs, column, after, gas: gas(), exported })
})

test('A4 分相采样、沉积遮挡与剩余气容不重复计量', () => {
  const g = drySite(),
    w = g.world,
    s = w.space,
    id = at()
  const slit: FaceEdit = {
    action: 'panel',
    cell: id,
    dir: 1,
    material: 'iron',
    fitting: 'valve',
    height: 0.4,
    span: 0.2,
    opening: 1,
  }
  build(g, [...shell(id, 1, 1, 1), slit])
  expect(injectSolid(g, id, 'molten_lead', 225, 25)).toBeCloseTo(225, 7)
  expect(injectWater(g, id, 900, 25, 12)).toBeCloseTo(900, 7)
  expect(gasVolume(w, id)).toBeCloseTo(1125, 7)
  expect(depthM(depositAt(s, id) + liquidAt(s, id), 2250)).toBeCloseTo(0.5, 8)
  expect(gasLink(w, id, 1)).toBeCloseTo(0, 8)
  expect(injectSolid(g, id, 'molten_lead', 562.5, 25)).toBeCloseTo(562.5, 7)
  const valve = panelAt(s, id, 1)!
  expect(slot(valve).lo).toBeCloseTo(0.3, 8)
  expect(slot(valve).hi).toBeCloseTo(0.5, 8)
  expect(clearance(w, id, 1, valve)).toBeCloseTo(0.75, 8)
  // The submerged opening seals the air. The 12 bar feed must stop
  // before all 450 L fit, leaving V = 2250 * 1.01325 / 12.
  expect(injectSolid(g, id, 'molten_lead', 450, 25)).toBeCloseTo(562.5 - (2250 * 1.01325) / 12, 7)
  expect(readAir(g, id).pressure).toBeCloseTo(12, 6)
  expect(clearance(w, id, 1, valve)).toBe(0)
})

test('A4 两层气团仅经开孔交换，气体耗尽后保持真空', () => {
  const g = drySite(),
    low = at(),
    high = at(0, 0, 1)
  const hatch: FaceEdit = {
    action: 'panel',
    cell: low,
    dir: UP,
    material: 'iron',
    fitting: 'valve',
    opening: 0,
  }
  build(g, [...shell(low, 1, 1, 2), hatch])
  setAirStock(g, low, { n2: 2250 }, 25)
  setAirStock(g, high, { co2: 2250 }, 25)
  settle(g, 1)
  expect(readAir(g, low).fractions.co2 ?? 0).toBe(0)
  expect(readAir(g, high).fractions.co2).toBe(1)
  build(g, [{ ...hatch, opening: 0.5 }])
  settle(g, 2)
  expect(readAir(g, low).fractions.co2).toBeGreaterThan(0.01)
  for (const key of ['n2', 'co2']) {
    expect(
      [low, high].reduce((n, id) => {
        const a = readAir(g, id)
        return n + a.amountSL * (a.fractions[key] ?? 0)
      }, 0),
    ).toBeCloseTo(2250, 5)
  }
  build(g, [hatch])
  expect(withdrawAir(g, readAir(g, low), 5000)).toBeCloseTo(2250, 3)
  settle(g, 1)
  expect(readAir(g, low).amountSL).toBe(0)
})
