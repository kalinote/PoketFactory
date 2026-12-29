import { test, expect } from 'vitest'
import { getBuildingPowerDemand } from '@/buildings/kinds'
import { CELL_L } from '@/data/scale'
import { bindProbe, measure } from '@/simulation/fluid/probes'
import { sampleAllControls } from '@/simulation/fluid/control'
import { pumpHead } from '@/simulation/fluid/head'
import { stepHydraulics } from '@/simulation/hydraulics/solve'
import { getLiquidTotal } from '@/simulation/fluid/properties'
import { stepLiquids } from '@/simulation/space/liquid'
import { mixSpatialAir } from '@/simulation/space/atmosphere'
import { stepSimulation } from '@/simulation/step'
import { UP, liquidAt, panelAt, siteOf } from '@/world/space/geometry'
import { occupiedLevels } from '@/world/space/levels'
import { prepareOrder } from '@/world/routing/order'
import { routeHead } from '@/world/routing/estimate'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { drySite } from '../../scripts/metric-sites'
import { charge, column, fillColumn, pipeAt, port, row, siphon } from './hyd-helpers'
import { at, build, place, sumWater, measureLab, run, evaporatedWater } from './z-helpers'

test('H2 30 Hz、60 Hz 与反序开放边界 · 液量和稳态压差一致', () => {
  function simulate(hz: number, reverse = false) {
    const { g, s, total } = row(1, 0)
    if (reverse) {
      s.panels = new Map([...s.panels].reverse())
      s.liquids = new Map([...s.liquids].reverse())
    }
    const inventory = sumWater(g) + total()
    // Both open surfaces have to displace the actual gas in the same tick.
    for (let n = 0; n < hz * 220; n++) {
      stepHydraulics(g, 1 / hz)
      stepLiquids(g, 1 / hz)
      mixSpatialAir(g)
    }
    const delta = (liquidAt(s, at()) - liquidAt(s, at(4))) / CELL_L
    const residual = sumWater(g) + total() - inventory
    expect(Math.abs(residual)).toBeLessThan(0.000001)
    expect(Math.abs(delta)).toBeLessThan(0.02)
    return { delta, source: liquidAt(s, at()), receiver: liquidAt(s, at(4)), residual }
  }
  const a = simulate(30),
    b = simulate(60),
    c = simulate(30, true)
  measureLab('H2 30 Hz', a)
  measureLab('H2 60 Hz', b)
  measureLab('H2 reverse', c)
  expect(Math.abs(b.source - a.source) / CELL_L).toBeLessThan(0.001)
  expect(a).toEqual(c)
}, 90000)

test('H3 逐步抬高干燥出口，净压差递减。没过源液面后停流，降低后恢复', () => {
  const { g, s, target, source, a, total } = row(0.8, 0, 'pipe', true)
  const history = [] as number[]
  const before = total() + sumWater(g)
  for (const h of [0, 0.25, 0.5, 0.75, 0.9, 0.25]) {
    target.height = h
    stepHydraulics(g, 1 / 30)
    history.push(source.rate!)
    stepLiquids(g, 1 / 30)
    mixSpatialAir(g)
    if (h === 0.9) {
      expect(source.rate).toBe(0)
      expect(a.head?.reason).toContain('背压')
    }
  }
  measureLab('H3 rising outlet', Object.fromEntries(history.map((q, i) => ['step' + i, q])))
  for (let j = 1; j < 5; j++) expect(history[j - 1]!).toBeGreaterThan(history[j]!)
  expect(history[5]).toBeGreaterThan(0)
  expect(liquidAt(s, at(4))).toBeGreaterThan(0)
  expect(sumWater(g) + total()).toBeCloseTo(before, 6)
})

test('H2 密闭满池拒收后不扣源库存，接收处打开后恢复充液', () => {
  const { g, s, source, target, total } = row(2, 1, 'pipe', true)
  build(g, [{ action: 'panel', cell: at(4), dir: UP, material: 'iron', fitting: 'wall' }])
  const before = total() + sumWater(g)
  for (let n = 0; n < 100; n++) stepHydraulics(g, 1 / 30)
  expect(source.rate).toBe(0)
  expect(target.rate).toBe(0)
  expect(liquidAt(s, at(4))).toBeCloseTo(CELL_L, 6)
  expect(liquidAt(s, at(4, 0, 1))).toBe(0)
  expect(total() + sumWater(g)).toBeCloseTo(before, 6)
  build(g, [{ action: 'remove', cell: at(4), dir: UP }])
  stepHydraulics(g, 1 / 30)
  expect(source.rate).toBeGreaterThan(0)
  expect(target.rate).toBeLessThan(0)
  expect(total() + sumWater(g)).toBeCloseTo(before, 6)
})

test('H3 铺设前在真实干管路线上预报最高点、背压，预览不抽水', () => {
  const g = drySite()
  build(g, [...column(0), ...column(4), port(0, 1, 'outlet'), port(4, 3, 'inlet')])
  fillColumn(g, 0, 0.8)
  const order = prepareOrder(
    g,
    [1, 2, 3].map((x) => siteOf(at(x))),
    'pipe',
    'auto',
    0,
  )
  expect(order.error).toBeUndefined()
  const s = g.world.space
  const count = liquidAt(s, at())
  const normal = routeHead(g, order)
  expect(normal?.highest).toBe(at(1))
  expect(normal?.available).toBeCloseTo(0.8 * 0.0981, 6)
  const source = panelAt(s, at(), 1)!
  const target = panelAt(s, at(4), 3)!
  target.opening = 0
  expect(routeHead(g, order)).toMatchObject({ limit: at(3), warning: '接口已关闭' })
  target.opening = 1
  source.height = 0.9
  expect(routeHead(g, order)).toMatchObject({ limit: at(1), warning: expect.stringContaining('露出') })
  source.height = 0
  expect(routeHead(g, order)).toEqual(normal)
  fillColumn(g, 4, 1.2)
  expect(routeHead(g, order)).toMatchObject({ limit: at(3), warning: expect.stringContaining('背压') })
  expect(liquidAt(s, at())).toBe(count)
  expect(g.world.grid[20]![15]).toBeFalsy()
})

test('H4/H7 充液分支累加不得超过同一泵的流量和能量，转折面实测收支逐步一致', () => {
  const { g, ids, pump } = siphon()
  // Give the second outlet a real receiving pit. A nozzle facing dry
  // ground is blocked and cannot participate in sharing the pump.
  build(g, [{ action: 'dig', cell: at(3, -2, -1) }])
  const drain = place(g, 3, -1, 0, 'steam_trap', 0)
  if (drain.type !== 'steam_trap') throw Error()
  // Let air enter the freshly excavated cell before measuring parallel
  // flow. A vacuum at a brand new nozzle initially takes all the flow.
  run(g, 1)
  for (const id of ids) charge(g, id)
  place(g, 2, 2, 0, 'solar')
  const target = panelAt(g.world.space, at(4), 3)!
  const before = sumWater(g) + evaporatedWater(g)
  let both = 0
  recomputePowerGrid(g)
  let max = 0
  for (let i = 0; i < 120; i++) {
    stepSimulation(g, 1 / 30)
    const b = pipeAt(g, at(1))
    const q = b.head!.flowLS
    max = Math.max(q, max)
    if (drain.lastDrainLS > 0 && (target.rate ?? 0) < 0) both++
    expect(q).toBeCloseTo(drain.lastDrainLS - (target.rate ?? 0), 5)
    const budget = getBuildingPowerDemand(pump) * pump.powerRatio
    const e = pump.energy!
    expect(e.workKW + (e.fluidHeatKW ?? 0) + e.heatKW).toBeCloseTo(budget, 6)
    expect(e.workKW).toBeLessThanOrEqual(budget + 1e-7)
    expect(b.pressure).toBeLessThanOrEqual(pumpHead(pump.powerRatio) + 1e-6)
    expect(b.faceRates?.[2] ?? 0).toBeCloseTo(-pump.lastWaterLS!, 6)
    if (q > 0) expect(b.faceRates?.[UP]).toBeCloseTo(q, 6)
  }
  // A short, level outlet may use more than the flow achievable at
  // shutoff pressure, still within one pump's rated flow.
  measureLab('H7 branches', { max, both, first: -(target.rate ?? 0), second: drain.lastDrainLS })
  expect(both).toBe(120)
  expect(liquidAt(g.world.space, at(3, -2, -1))).toBeGreaterThan(0)
  expect(sumWater(g) + evaporatedWater(g)).toBeCloseTo(before, 3)
  expect(max).toBeCloseTo(200, 4)
  expect(target.rate).toBeCloseTo(-80, 4)
  expect(drain.lastDrainLS).toBeCloseTo(120, 4)
  expect(max).toBeLessThanOrEqual(200 + 1e-6)
  const m = pipeAt(g, at(2, 0, 1))
  expect(m.faceRates?.[1]).toBeCloseTo(-m.faceRates![3]!, 6)
  expect(getLiquidTotal(m.fluids)).toBeCloseTo(100, 4)
})

test('H5 双阈值和延时在 30/60 Hz 和颠倒楼层时动作时刻相同', () => {
  function one(hz: number, rev = false) {
    const { g } = siphon()
    build(g, [{ action: 'panel', cell: at(3, 1), dir: 1, material: 'iron', fitting: 'valve', opening: 0 }])
    const p = { ...siteOf(at(2, 0, 1)), kind: 'device' as const }
    const gate = panelAt(g.world.space, at(3, 1), 1)!
    gate.control = {
      x: p.x,
      y: p.y,
      signal: 'level',
      probe: bindProbe(g, p),
      low: 20,
      high: 70,
      delay: 0.2,
      running: false,
      above: true,
    }
    place(g, 2, 2, 0, 'solar')
    recomputePowerGrid(g)
    const worlds = occupiedLevels(g.world)
    if (rev) worlds.reverse()
    const times = []
    for (let step = 0; step < hz * 7; step++) {
      const t = step / hz
      const n = t < 0.5 || t >= 4 ? 10 : t < 2 ? 90 : 45
      const sensor = pipeAt(g, at(2, 0, 1))
      sensor.fluids = { water: n }
      const initial = gate.control.running
      sampleAllControls(g, worlds, 1 / hz)
      if (gate.control.running !== initial) times.push((step + 1) / hz)
    }
    expect(gate.opening).toBe(0)
    return times
  }
  expect(one(30)).toEqual([0.7, 4.2])
  expect(one(30, true)).toEqual(one(60))
})

test('H4 管路两端都能追踪干管和积气位置，气体、液体测点独立', () => {
  const { g, ids } = siphon()
  ids.forEach((id) => charge(g, id))
  const crest = at(2, 0, 1)
  const n = pipeAt(g, crest)
  charge(g, crest, { water: 99 })
  n.held = { n2: 1 }
  run(g, 1 / 30)
  for (const id of [at(1), at(3)]) {
    const b = pipeAt(g, id)
    expect(b.head?.limit).toBe(crest)
    expect(b.head?.reason).toContain('积气')
    expect(b.head?.reason).toContain('受限段')
  }
  expect(measure(g, { ...siteOf(crest), kind: 'device', face: 1 }, 'liquidFlow').value).toBe(0)
  expect(measure(g, { ...siteOf(at(4)), kind: 'cell' }, 'surface').value).toBeNull()
})
