import { expect, test } from 'vitest'
import { CELL_L } from '@/data/scale'
import { P_ATM_BAR } from '@/data/balance'
import { surface } from '@/simulation/space/liquid'
import { stepHydraulics } from '@/simulation/hydraulics/solve'
import { stepSimulation } from '@/simulation/step'
import { liquidAt } from '@/world/space/geometry'
import { at, measureLab, sumWater, evaporatedWater, run } from './z-helpers'
import { row } from './hyd-helpers'

test('H2 敞口连通、双向与抬高的取液口 · 真实格容', () => {
  const { g, s, source, target, total } = row()
  const before = sumWater(g) + total()
  expect(before).toBe(CELL_L)
  for (let i = 0; i < 30 * 220; i++) {
    stepSimulation(g, 1 / 30)
    if (i === 30 * 20) {
      expect(source.rate).toBeGreaterThan(0)
      expect(target.rate).toBeLessThan(0)
    }
  }
  const delta = (liquidAt(s, at()) - liquidAt(s, at(4))) / CELL_L
  measureLab('H2', { delta, total: total(), received: liquidAt(s, at(4)), gas: evaporatedWater(g) })
  expect(Math.abs(delta)).toBeLessThan(0.02)
  expect(sumWater(g) + total() + evaporatedWater(g)).toBeCloseTo(before, 1)
  source.height = target.height = 0.95
  const reserve = total()
  run(g, 1)
  expect(source.rate).toBe(0)
  expect(target.rate).toBe(0)
  expect(total()).toBeCloseTo(reserve, 6)
})

test('H3 关闭末端时三米静压，恢复后重力连续送液，收液量超过初始管存', () => {
  const { g, s, a, d, source, target, total } = row(3, 0, 'pipe', true)
  const before = total()
  target.opening = 0
  stepHydraulics(g, 1 / 30)
  expect(surface(g, at()).head - P_ATM_BAR).toBeCloseTo(0.2943, 4)
  expect(d.pressure).toBeCloseTo(0.2943, 4)
  expect(source.rate).toBe(0)
  target.opening = 1
  run(g, 15)
  measureLab('H3', {
    source: source.rate,
    received: liquidAt(s, at(4)),
    pressure: a.pressure,
    tail: d.pressure,
  })
  expect(liquidAt(s, at(4))).toBeGreaterThan(before)
  expect(a.pressure).toBeGreaterThan(d.pressure)
  expect(total()).toBeCloseTo(before, 4)
  expect(sumWater(g) + total() + evaporatedWater(g)).toBeCloseTo(before + CELL_L * 3, 1)
})

test('H2 同一路线逆向均压，单向口不会倒送', () => {
  const { g, source, target } = row(0, 1, 'pipe', true)
  stepSimulation(g, 1 / 30)
  expect(source.rate).toBeLessThan(0)
  expect(target.rate).toBeGreaterThan(0)
  source.fitting = 'outlet'
  stepHydraulics(g, 1 / 30)
  expect(target.rate).toBe(0)
})
