import { test, expect } from 'vitest'
import { pipeCapacity } from '@/simulation/thermal/process'
import { exchangePhases } from '@/simulation/fluid/phaseChange'
import { waterRule, at, measureLab, run, place, evaporatedWater, sumWater } from './z-helpers'
import { pipeAt, siphon, charge, fillColumn } from './hyd-helpers'
import { liquidAt } from '@/world/space/geometry'
import { demolishAt } from '@/world/placement'
import { atLevel } from '@/world/space/levels'
import { stepHydraulics } from '@/simulation/hydraulics/solve'
import { siteOf } from '@/world/space/geometry'

test('H4 同一座倒 U 形管 · 干管、灌注、停泵、破真空、排气再灌注', () => {
  const { g, s, pump, source, target, ids, total } = siphon()
  const before = sumWater(g)
  run(g, 6)
  expect(liquidAt(s, at(4))).toBe(0)
  expect(total()).toBeCloseTo(100, 4)
  expect(pipeAt(g, at(1, 0, 1)).head?.reason).toContain('灌')
  const crest = pipeAt(g, at(2, 0, 1))
  const site = siteOf(at(2, 2))
  const power = () => place(g, 2, 2, 0, 'solar')
  const stop = () => expect(demolishAt(g, site.x, site.y)).toBe(true)
  power()
  run(g, 10)
  measureLab('H4 prime', {
    total: total(),
    received: liquidAt(s, at(4)),
    pump: pump.lastWaterLS,
    crest: crest.pressure,
  })
  expect(pump.lastWaterLS).toBeGreaterThan(0)
  // The displacement and its replacement have already settled when
  // the player stops the pump. Waiting a tick to top up breaks a crest.
  expect(total()).toBeCloseTo(500, 4)
  expect(target.rate).toBeLessThan(0)
  stop()
  const first = liquidAt(s, at(4))
  run(g, 15)
  const after = liquidAt(s, at(4))
  measureLab('H4 on', { total: total(), received: after - first, flow: source.rate, crest: crest.pressure })
  expect(pump.lastWaterLS).toBe(0)
  expect(crest.pressure).toBeLessThan(0)
  expect(after - first).toBeGreaterThan(100)
  expect(source.rate).toBeGreaterThan(0)
  const vent = place(g, 2, -1, 1, 'vent')
  run(g, 2)
  const interrupted = liquidAt(s, at(4))
  run(g, 3)
  expect(target.rate).toBe(0)
  expect(liquidAt(s, at(4))).toBeCloseTo(interrupted, 2)
  expect(crest.head?.filled).toBe(false)
  expect(crest.head?.reason).toMatch(/灌|气/)
  power()
  run(g, 2)
  expect(vent.type).toBe('vent')
  const v = siteOf(at(2, -1, 1))
  expect(demolishAt(atLevel(g, 1), v.x, v.y)).toBe(true)
  stop()
  run(g, 3)
  measureLab('H4 recovered', {
    total: total(),
    received: liquidAt(s, at(4)),
    flow: source.rate,
    crest: crest.pressure,
  })
  expect(target.rate).toBeLessThan(0)
  expect(total()).toBeCloseTo(500, 3)
  expect(sumWater(g) + total() + evaporatedWater(g)).toBeCloseTo(before, 1)
  expect(ids.every((id) => pipeAt(g, id).head?.filled)).toBe(true)
})

test('H4 接收液面更高、最高点绝压不足或进气都不能维持无源输送', () => {
  const { g, s, ids, target } = siphon()
  ids.forEach((id) => charge(g, id))
  fillColumn(g, 4, 1.1)
  stepHydraulics(g, 1 / 30)
  expect(target.rate).toBe(0)
  s.liquids.delete(at(4))
  s.liquids.delete(at(4, 0, 1))
  const peak = pipeAt(g, at(2, 0, 1))
  peak.temp = 105
  stepHydraulics(g, 1 / 30)
  expect(target.rate).toBe(0)
  expect(peak.flowWarning).toContain('汽化')
  peak.temp = 25
  peak.held = { n2: 1 }
  stepHydraulics(g, 1 / 30)
  expect(target.rate).toBe(0)
  expect(peak.flowWarning).toContain('积气')
})

test('H4 饱和蒸汽压高于管顶绝压时从真实库存闪蒸，同时扣除汽化热', () => {
  const { g, ids, target } = siphon()
  for (const id of ids) charge(g, id)
  const peak = pipeAt(g, at(2, 0, 1))
  peak.temp = 99.9
  const inventory = peak.fluids.water!
  stepHydraulics(g, 1 / 30)
  expect(target.rate).toBe(0)
  expect(peak.pressure).toBeLessThan(0)
  expect(peak.head?.reason).toContain('汽化')
  const cap = pipeCapacity(peak)
  const before = peak.temp
  exchangePhases(peak, 1 / 30, cap)
  const vapor = peak.held?.[waterRule.gas] ?? 0
  const evaporated = vapor / waterRule.slPerL
  expect(vapor).toBeGreaterThan(0)
  expect(peak.fluids.water! + evaporated).toBeCloseTo(inventory, 9)
  expect((before - peak.temp) * cap).toBeCloseTo(evaporated * waterRule.vaporization, 6)
  expect(peak.temp).toBeLessThan(before)
  stepHydraulics(g, 1 / 30)
  expect(target.rate).toBe(0)
  expect(peak.head?.filled).toBe(false)
})
