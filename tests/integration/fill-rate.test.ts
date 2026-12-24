import { test, expect } from 'vitest'
import { at, build, place, lab } from './z-helpers'
import { cellVolume, liquidAt } from '@/world/space/geometry'
import { addLiquid } from '@/simulation/space/matter'
import { stepSimulation } from '@/simulation/step'
import { FIXED_SIM_DT as dt } from '@/app/clock'
import { initializeWatershed } from '@/world/watershed'
import { pumpHead, pressureAlong } from '@/simulation/fluid/head'
import { pipeLiquidRate } from '@/simulation/fluid/liquids'
import { pumpWater } from '@/simulation/fluid/pump'
import { PUMP_RATE_LS, STEAM_TRAP_RATE_LS } from '@/data/balance'

function productionScale() {
  const g = lab()
  delete g.world.space.liters
  return g
}
function fill(g: ReturnType<typeof lab>, id: number, seconds: number) {
  const w = g.world
  expect(cellVolume(w, id)).toBe(3600)
  for (let i = 1; i <= seconds / dt; i++) {
    stepSimulation(g, dt)
    if (liquidAt(w.space, id) >= 3599.99) return i * dt
  }
  throw Error('注水超时，实际升数 ' + liquidAt(w.space, id))
}

function rig(length: number) {
  const g = productionScale(),
    w = g.world,
    s = w.space
  w.ores = {}
  w.obstacles = {}
  w.hubTiles.clear()
  const id = at(length + 1, 0, -1)
  build(
    g,
    [at(-2, 0, -1), at(-1, 0, -1), id].map((cell) => ({ action: 'dig', cell })),
  )
  for (const x of [-1, -2]) addLiquid(s, at(x, 0, -1), { water: 3300 }, 20)
  const p = place(g, -1, 0, 0, 'pump', 1)
  place(g, -1, 1, 0, 'terminal')
  place(g, -2, 1, 0, 'solar')
  for (let x = 0; x < length; x++) place(g, x, 0, 0, 'pipe')
  place(g, length, 0, 0, 'steam_trap', 1)
  if (p.type !== 'pump') throw Error()
  return { g, p, id }
}
test.each([1, 8])('正式格容单泵 %i 格空低压管注水，含首次充管时间', (length) => {
  const { g, p, id } = rig(length)
  const seconds = fill(g, id, 22)
  expect(seconds).toBeGreaterThanOrEqual(18)
  expect(seconds).toBeLessThanOrEqual(length === 1 ? 18.3 : 21)
  expect(p.powerRatio).toBe(1)
  expect(g.world.space.ledger.pipeOut).toBeCloseTo(200 * seconds, 2)
  expect(g.world.space.ledger.pipeIn).toBeCloseTo(3600, 2)
})
test('正式格容天然河岸注水，河源按有限流量记账，一块太阳能板可供单泵', () => {
  const g = productionScale(),
    w = g.world,
    s = w.space
  initializeWatershed(g, 'new')
  const id = at(12, 12, -1)
  build(g, [{ action: 'dig', cell: id }])
  place(g, 12, 15, 0, 'pump', 0)
  place(g, 12, 14, 0, 'pipe', 0)
  place(g, 12, 13, 0, 'steam_trap', 0)
  place(g, 11, 12, 0, 'terminal')
  place(g, 10, 12, 0, 'solar')
  expect(w.powerState.totalDemand).toBe(15)
  expect(w.powerState.totalSupply).toBe(25)
  const seconds = fill(g, id, 19)
  expect(seconds).toBeGreaterThanOrEqual(18)
  expect(seconds).toBeLessThanOrEqual(18.3)
  const source = s.hydrology!.boundaries.find((b) => b.kind === 'headwater')!
  expect(s.ledger.lakeIn).toBeCloseTo(source.total, 3)
  expect(source.total).toBeGreaterThan(50.4 * seconds)
  expect(source.total).toBeLessThan(source.limit * seconds)
  expect(s.ledger.pipeOut).toBeCloseTo(200 * seconds, 2)
  expect(s.ledger.lakeOut).toBeGreaterThan(0)
}, 120000)
test('泵供电、管道压降与不同倾角的流量上限', () => {
  expect([PUMP_RATE_LS, STEAM_TRAP_RATE_LS]).toEqual([200, 250])
  const { g, p } = rig(1)
  for (const ratio of [0, 0.5, 1]) {
    p.powerRatio = ratio
    pumpWater(g, dt)
    expect(p.lastWaterLS).toBeCloseTo(200 * ratio)
  }
  expect(pumpHead(0.5)).toBeCloseTo(1.8)
  const head = pumpHead(1)
  expect(head).toBe(2.8)
  for (const dz of [-1, 0, 1]) {
    const length = Math.hypot(1, dz)
    const target = pressureAlong({ water: 1 }, head, dz, 200, length)
    expect(target).toBeCloseTo(2.8 - 0.0981 * dz - 0.04 * length)
    expect(pipeLiquidRate(head - target - 0.0981 * dz, 1, head, 600) / length).toBeCloseTo(200)
  }
})
