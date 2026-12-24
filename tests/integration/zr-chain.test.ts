import { test, expect } from 'vitest'
import { isContainer, isPipe } from '@/buildings/guards'
import { RoutePlan } from '@/world/plan'
import { estimatePressure } from '@/world/routing/estimate'
import { buildingAt, siteOf, heightOf } from '@/world/space/geometry'
import { occupiedLevels } from '@/world/space/levels'
import { unsupported } from '@/world/space/support'
import { injectLiquid } from '@/simulation/space/liquid'
import { stepSimulation } from '@/simulation/step'
import { wallReading } from '@/simulation/thermal/immersion'
import { at, build, place, lab, waterEquivalent, evaporatedWater, measureLab } from './z-helpers'
import { checkpoint } from './experiment'

function factory() {
  const g = lab()
  const cut = (x: number, depth: number, y = 0) =>
    Array.from({ length: depth }, (_, i) => ({ action: 'dig' as const, cell: at(x, y, -1 - i) }))
  build(g, [
    ...cut(-1, 1),
    ...[1, 2, 3, 4, 5, 6, 7].flatMap((x) => cut(x, 4)),
    ...[9, 10, 11, 12, 13].flatMap((x) => cut(x, 2)),
    ...cut(14, 1),
    ...cut(9, 2, -2),
    ...cut(9, 2, -3),
  ])
  expect(injectLiquid(g, at(-1, 0, -1), { water: 900 }, 45, 10)).toBeCloseTo(900)
  for (let x = 9; x <= 13; x++) expect(injectLiquid(g, at(x, 0, -2), { water: 80 }, 17, 10)).toBeCloseTo(80)
  const pump = place(g, -1, 0, 0, 'pump', 1)
  place(g, -1, 1, 0, 'terminal')
  place(g, -2, 1, 0, 'solar')
  const high = new RoutePlan(g, 'pipe')
  high.add(siteOf(at(-1)), siteOf(at(8)))
  expect(high.reason(g)).toBe('')
  expect(high.order?.posts.size).toBe(1)
  expect(pump.powered).toBe(true)
  const estimate = estimatePressure(g, high.order!)
  expect(estimate?.remaining).toBeGreaterThan(0)
  expect(estimate?.remaining).toBeLessThan(2.8)
  expect(high.commit(g)).toBe(true)
  place(g, 9, 0, 0, 'steam_trap', 1)
  const take = place(g, 9, 0, -2, 'pump', 1)
  place(g, 9, -2, -2, 'terminal')
  place(g, 9, -3, -2, 'solar')
  expect(take.powered).toBe(true)
  const bed = new RoutePlan(g, 'pipe', 'bed')
  bed.add(siteOf(at(10)), siteOf(at(15)))
  expect(bed.reason(g)).toBe('')
  expect(bed.order?.ids.map(heightOf)).toEqual([-2, -2, -2, -2, -1, 0])
  expect(bed.commit(g)).toBe(true)
  place(g, 16, 0, 0, 'tank', 1)
  return g
}
function read(g: ReturnType<typeof lab>) {
  const s = g.world.space
  let lines = 0,
    basin = 0,
    bank = 0,
    receiver = 0
  for (const w of occupiedLevels(g.world))
    for (const row of w.grid)
      for (const b of row) {
        if (isContainer(b)) {
          const water = waterEquivalent(b.fluids, b.held)
          if (b.type === 'tank') receiver += water
          else lines += water
        }
      }
  for (const [id, c] of s.liquids)
    for (const l of c.layers) {
      const x = siteOf(id).x
      if (x === 13) bank += waterEquivalent(l.fluids)
      else if (x >= 23) basin += waterEquivalent(l.fluids)
      else expect(waterEquivalent(l.fluids)).toBeCloseTo(0, 6)
    }
  const evap = evaporatedWater(g)
  const total = bank + lines + basin + receiver + evap
  return { bank, lines, basin, receiver, evap, total }
}
test('ZR-7 完整工厂，岸边抽水、跨坑悬排、池底换热、爬坡出池与重载守恒', async () => {
  const g = factory(),
    s = g.world.space
  const score = read(g),
    ledger = { ...s.ledger }
  expect(score.total).toBeCloseTo(1300, 6)
  let pumped = 0,
    drained = 0,
    coupled = 0,
    drawn = 0,
    maxPressure = 0,
    maxTemp = 0
  const dt = 1 / 15
  for (let i = 0; i < 45 / dt; i++) {
    stepSimulation(g, dt)
    const bank = buildingAt(g.world, at(-1)),
      trap = buildingAt(g.world, at(9)),
      lift = buildingAt(g.world, at(9, 0, -2))
    const wet = buildingAt(g.world, at(10, 0, -2))
    if (bank?.type !== 'pump' || lift?.type !== 'pump' || trap?.type !== 'steam_trap' || !isPipe(wet))
      throw Error()
    pumped += (bank.lastWaterLS ?? 0) * dt
    drained += trap.lastDrainLS * dt
    drawn += (lift.lastWaterLS ?? 0) * dt
    if (wallReading(g.world, at(10, 0, -2)).wet > 0) coupled += Math.abs(wet.wallKW ?? 0) * dt
    maxPressure = Math.max(maxPressure, wet.pressure)
    maxTemp = Math.max(maxTemp, wet.temp)
    if ([0, 74, 299, 674].includes(i)) {
      const inventory = read(g)
      measureLab('ZR-chain-' + (i + 1), {
        ...inventory,
        pumped,
        drained,
        drawn,
        coupled,
        maxPressure,
        maxTemp,
      })
      expect(inventory.total).toBeCloseTo(score.total, 4)
    }
  }
  const after = read(g)
  expect(after.receiver).toBeGreaterThan(1)
  expect(coupled).toBeGreaterThan(0)
  expect(drained).toBeGreaterThan(5)
  expect(maxPressure).toBeGreaterThan(0.15)
  expect(pumped).toBeCloseTo(s.ledger.pipeOut - ledger.pipeOut - drawn, 5)
  expect(drained).toBeCloseTo(s.ledger.pipeIn - ledger.pipeIn, 5)
  expect(s.ledger.lakeIn + s.ledger.lakeOut).toBe(0)
  for (const copy of await checkpoint(g)) {
    expect(unsupported(copy.world)).toBeNull()
    expect(read(copy).total).toBeCloseTo(after.total, 4)
    for (let i = 0; i < 10; i++) stepSimulation(copy, dt)
    expect(read(copy).total).toBeCloseTo(after.total, 4)
  }
}, 120000)
