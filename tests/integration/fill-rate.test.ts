import { drySite, metricSite } from '../../scripts/metric-sites'
import { measureLab } from './z-helpers'
import { isPipe } from '@/buildings/guards'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { test, expect } from 'vitest'
import { at, build, place, lab } from './z-helpers'
import { cellVolume, liquidAt } from '@/world/space/geometry'
import { addLiquid } from '@/simulation/space/matter'
import { stepSimulation } from '@/simulation/step'
import { FIXED_SIM_DT as dt } from '@/app/clock'
import { initializeWatershed } from '@/world/watershed'
import { pumpHead, pressureAlong } from '@/simulation/fluid/head'
import { pipeLiquidRate } from '@/simulation/fluid/liquids'
import { stepTrap } from '@/simulation/fluid/trap'
import { stepLiquids } from '@/simulation/space/liquid'
import { stepMedia } from '@/simulation/environment/media'
import { pumpWater } from '@/simulation/fluid/pump'
import { PUMP_RATE_LS, STEAM_TRAP_RATE_LS } from '@/data/balance'

function legacyScale() {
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

function rig(length: number, metric = false) {
  const g = metric ? drySite() : legacyScale(),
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
  for (const x of [-1, -2]) addLiquid(s, at(x, 0, -1), { water: metric ? 2062.5 : 3300 }, 20)
  const p = place(g, -1, 0, 0, 'pump', 1)
  place(g, -1, 1, 0, 'terminal')
  place(g, -2, 1, 0, 'solar')
  for (let x = 0; x < length; x++) place(g, x, 0, 0, 'pipe')
  place(g, length, 0, 0, 'steam_trap', 1)
  if (p.type !== 'pump') throw Error()
  return { g, p, id }
}
test.each([1, 8])('原尺度格容单泵 %i 格空低压管注水，含首次充管时间', (length) => {
  const { g, p, id } = rig(length)
  const seconds = fill(g, id, 22)
  expect(seconds).toBeGreaterThanOrEqual(18)
  expect(seconds).toBeLessThanOrEqual(length === 1 ? 18.3 : 21)
  expect(p.powerRatio).toBe(1)
  expect(g.world.space.ledger.pipeOut).toBeCloseTo(200 * seconds, 2)
  expect(g.world.space.ledger.pipeIn).toBeCloseTo(3600, 2)
})
test('原尺度格容天然河岸注水，河源按有限流量记账，一块太阳能板可供单泵', () => {
  const g = legacyScale(),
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

// Separate cold-start losses from the 11.25 s net pumping time.
function metricFill(g: ReturnType<typeof lab>, id: number, limit: number, tag: string) {
  const w = g.world,
    s = w.space
  expect(cellVolume(w, id)).toBe(2250)
  let first = 0,
    atEight = 0,
    steady = 0
  for (let i = 1; i <= Math.ceil(limit / dt); i++) {
    stepSimulation(g, dt)
    const level = liquidAt(s, id)
    if (!first && level > 1e-4) first = i * dt
    if (i === 240) atEight = level
    if (i === 330) steady = (level - atEight) / 3
    if (i % 30 === 0)
      measureLab(tag + '-curve', { t: i / 30, level, inPipe: s.ledger.pipeOut - s.ledger.pipeIn })
    if (level >= 2249.99) {
      const seconds = i * dt
      measureLab(tag, { first, seconds, steady, retained: s.ledger.pipeOut - s.ledger.pipeIn })
      expect(Math.abs(steady - 200)).toBeLessThanOrEqual(2)
      expect(seconds).toBeGreaterThanOrEqual(11.25)
      expect(seconds).toBeLessThanOrEqual(limit + 1e-7)
      expect(s.ledger.pipeIn).toBeCloseTo(2250, 2)
      expect(s.ledger.pipeOut).toBeCloseTo(200 * seconds, 2)
      return seconds
    }
  }
  throw Error('单泵注水超时，实收 ' + liquidAt(s, id) + ' L')
}
test('A7 预充满管，排液口按 80% 占空比受控出液，泵实际补足相同库存', () => {
  const { g, id } = rig(1, true)
  const pipe = g.world.grid[20]![14],
    trap = g.world.grid[20]![15]
  if (!isPipe(pipe) || trap?.type !== 'steam_trap') throw Error()
  pipe.fluids = { water: 100 }
  syncLegacyFluidFields(pipe)
  pipe.pressure = 2.8
  let ticks = 0
  while (liquidAt(g.world.space, id) < 2249.99 && ticks < 345) {
    stepTrap(g, 15, 20, trap, dt * 0.8)
    pumpWater(g, dt)
    stepLiquids(g, dt)
    stepMedia(g, dt)
    ticks++
    expect(pipe.volL).toBeCloseTo(100, 4)
    expect(liquidAt(g.world.space, id)).toBeCloseTo(Math.min(2250, 200 * ticks * dt), 3)
  }
  expect(ticks).toBe(338)
  measureLab('UNIT-A7-precharged', { seconds: ticks * dt, pipe: pipe.volL })
})
test.each([1, 8])('A7 米制单泵 · %i 格空管', (length) => {
  const { g, id, p } = rig(length, true)
  metricFill(g, id, length === 1 ? 11.6 : 14.5, 'UNIT-A7-' + length)
  expect(p.powerRatio).toBe(1)
})
test('A7 正式河岸 · 一块光伏、一泵一管、一个排液口', () => {
  const g = metricSite(),
    w = g.world
  const id = at(12, 12, -1)
  build(g, [{ action: 'dig', cell: id }])
  place(g, 12, 15, 0, 'pump', 0)
  place(g, 12, 14, 0, 'pipe', 0)
  place(g, 12, 13, 0, 'steam_trap', 0)
  place(g, 11, 12, 0, 'terminal')
  place(g, 10, 12, 0, 'solar')
  expect(w.powerState.totalDemand).toBe(15)
  expect(w.powerState.totalSupply).toBe(25)
  const seconds = metricFill(g, id, 11.6, 'UNIT-A7-river')
  const source = w.space.hydrology!.boundaries.find((b) => b.kind === 'headwater')!
  expect(source.total).toBeGreaterThan(0)
  expect(source.total).toBeLessThan(900 * seconds)
  expect(w.space.ledger.lakeIn).toBeCloseTo(source.total, 4)
})

test('A7 米制泵断电、半电、出口堵塞或只够半升时只扣实收量', () => {
  const { g, p } = rig(1, true)
  const s = g.world.space
  const pipe = g.world.grid[20]![14]
  if (!isPipe(pipe)) throw Error()
  for (const [ratio, stored, received] of [
    [0, 0, 0],
    [0.5, 0, 100 * dt],
    [1, 100, 0],
    [1, 99.5, 0.5],
    [1, 0, 200 * dt],
  ] as const) {
    p.powerRatio = ratio
    pipe.fluids = stored ? { water: stored } : {}
    syncLegacyFluidFields(pipe)
    const before = liquidAt(s, at(-1, 0, -1))
    const metered = s.ledger.pipeOut
    pumpWater(g, dt)
    expect(p.lastWaterLS! * dt).toBeCloseTo(received, 8)
    expect(pipe.volL).toBeCloseTo(stored + received, 8)
    expect(before - liquidAt(s, at(-1, 0, -1))).toBeCloseTo(received, 8)
    expect(s.ledger.pipeOut - metered).toBeCloseTo(received, 8)
  }
})
