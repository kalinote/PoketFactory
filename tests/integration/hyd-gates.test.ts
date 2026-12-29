import { expect, test } from 'vitest'
import { drySite } from '../../scripts/metric-sites'
import { GATE_KW } from '@/data/balance'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { bindProbe, measure } from '@/simulation/fluid/probes'
import { sampleAllControls } from '@/simulation/fluid/control'
import { stepLiquids, surface } from '@/simulation/space/liquid'
import { addLiquid } from '@/simulation/space/matter'
import { portView, spillView } from '@/simulation/hydraulics/inspection'
import { mixSpatialAir } from '@/simulation/space/atmosphere'
import { setAirStock } from '@/simulation/environment/air'
import { shell } from '@/world/space/edit'
import { occupiedLevels } from '@/world/space/levels'
import { gasLink } from '@/world/space/links'
import { CELL_L } from '@/data/scale'
import { liquidAt, panelAt, siteOf, UP } from '@/world/space/geometry'
import { demolishAt } from '@/world/placement'
import { at, build, measureLab, place, sumWater } from './z-helpers'

function sluice(opening = 0.8) {
  const g = drySite()
  build(g, [
    ...shell(at(), 2, 1, 2).filter((p) => p.dir !== UP),
    {
      action: 'panel',
      cell: at(),
      dir: 1,
      material: 'iron',
      fitting: 'valve',
      height: 0.5,
      span: 1,
      opening,
    },
  ])
  const s = g.world.space
  const gate = panelAt(s, at(), 1)!
  addLiquid(s, at(), { water: CELL_L * 0.5 }, 25)
  return { g, s, gate }
}

test('H5 矩形闸板从下沿抬升，液下与露出部分同一步分别过液、通气和计量', () => {
  const { g, s, gate } = sluice()
  const readings = portView(g, gate)
  expect(readings.area).toBeCloseTo(1.2)
  expect(readings.wetArea).toBeCloseTo(0.75)
  expect(gasLink(g.world, at(), 1)).toBeCloseTo(0.3)
  const p = { ...siteOf(at()), kind: 'panel' as const, face: 1 as const }
  setAirStock(g, at(), { n2: 1300 }, 25)
  stepLiquids(g, 1 / 30)
  const rate = gate.rate!
  expect(rate).toBeGreaterThan(0)
  expect(liquidAt(s, at(1))).toBeCloseTo(rate / 30)
  mixSpatialAir(g)
  expect(measure(g, p, 'liquidFlow').value).toBe(rate)
  expect(measure(g, p, 'gasFlow').value).toBeGreaterThan(0)
  gate.opening = 0
  stepLiquids(g, 1 / 30)
  expect(gate.rate).toBe(0)
  expect(gasLink(g.world, at(), 1)).toBe(0)
  expect(sumWater(g)).toBeCloseTo(CELL_L / 2)
})

test('H5 双档水位控制 · 保持段 60 秒、动作行程、失联、断电、手动接管', () => {
  const { g, gate, s } = sluice(0)
  place(g, 0, 1, 0, 'terminal')
  place(g, 1, 1, 0, 'solar')
  const meter = place(g, 2, 1, 0, 'pipe')
  if (meter.type !== 'pipe') throw Error()
  const sensor = meter
  if (sensor.type !== 'pipe') throw Error()
  const pos = { ...siteOf(at(2, 1)), kind: 'device' as const }
  gate.control = {
    probe: bindProbe(g, pos),
    x: pos.x,
    y: pos.y,
    signal: 'level',
    low: 20,
    high: 70,
    running: false,
    above: true,
    failOpen: 0.3,
    delay: 0.2,
  }
  recomputePowerGrid(g)
  expect(g.world.powerState.totalDemand).toBeCloseTo(GATE_KW)
  const floors = occupiedLevels(g.world)
  function sample(seconds: number, n: number) {
    for (let i = 0; i < Math.round(30 * seconds); i++) {
      sensor.fluids = { water: n + Math.sin(i) * 2 }
      sampleAllControls(g, floors, 1 / 30)
    }
  }
  sample(0.1, 80)
  expect(gate.opening).toBe(0)
  sample(1, 80)
  expect(gate.opening).toBeGreaterThan(0)
  expect(gate.opening).toBeLessThan(0.6)
  sample(60, 50)
  expect(gate.opening).toBe(1)
  expect(gate.control.changes).toBe(1)
  sample(3, 10)
  expect(gate.opening).toBe(0)
  sample(60, 50)
  expect(gate.control.changes).toBe(2)
  const solar = siteOf(at(1, 1))
  expect(demolishAt(g, solar.x, solar.y)).toBe(true)
  sample(3, 90)
  expect(gate.driveRatio).toBe(0)
  expect(gate.opening).toBe(0.3)
  place(g, 1, 1, 0, 'solar')
  sample(3, 90)
  expect(gate.opening).toBe(1)
  sensor.fluids = {}
  expect(demolishAt(g, pos.x, pos.y)).toBe(true)
  place(g, 2, 1, 0, 'pipe')
  sample(3, 0)
  expect(gate.signalValue).toBeNull()
  expect(gate.opening).toBe(0.3)
  gate.control.manual = true
  gate.opening = 0.75
  recomputePowerGrid(g)
  sample(2, 20)
  expect(gate.opening).toBe(0.75)
  expect(g.world.powerState.totalDemand).toBe(0)
  gate.control.manual = false
  gate.control.probe = bindProbe(g, pos)
  recomputePowerGrid(g)
  sample(3, 0)
  expect(gate.opening).toBe(0)
  expect(s.panels.size).toBeGreaterThan(0)
})

test('H1 同一实流入边界 · 原河道、填坝、最低堰口溢流、拆坝收支', { timeout: 120_000 }, () => {
  const g = drySite(),
    s = g.world.space,
    h = s.hydrology!
  const creek = (x: number, z = -2) => at(x, 0, z)
  const cells = Array.from({ length: 9 }, (_, x) => [creek(x, -1), creek(x)]).flat()
  build(
    g,
    cells.map((cell) => ({ action: 'dig', cell })),
  )
  for (let i = 0; i < 9; i++) addLiquid(s, creek(i), { water: CELL_L * 0.4 }, 25)
  const before = sumWater(g)
  const incoming = {
    kind: 'spring' as const,
    xy: at(),
    level: -0.05,
    limit: 180,
    total: 0,
    heat: 0,
    temp: 25,
    fractions: { water: 1 },
    stock: {},
  }
  const outgoing = { ...incoming, kind: 'outflow' as const, xy: at(8), level: -1, limit: 1300, stock: {} }
  h.boundaries.push(incoming, outgoing)
  const depth = () => surface(g, creek(2)).depth
  function step(seconds: number) {
    for (let i = 0; i < seconds * 30; i++) stepLiquids(g, 1 / 30)
    expect(sumWater(g) - before).toBeCloseTo(s.ledger.lakeIn - s.ledger.lakeOut, 4)
  }
  step(14)
  const base = depth()
  build(g, [
    { action: 'fill', cell: creek(4) },
    { action: 'fill', cell: creek(4, -1) },
  ])
  step(16)
  const held = depth()
  expect(held).toBeGreaterThan(base)
  const dryBank = liquidAt(s, at(4, 1))
  build(g, [{ action: 'dig', cell: creek(4, -1) }])
  const sill = spillView(g, creek(2))
  expect(sill?.height).toBe(-1)
  step(52)
  const over = depth(),
    passed = incoming.total
  const delivered = outgoing.total
  expect(liquidAt(s, creek(4, -1))).toBeGreaterThan(0)
  expect(liquidAt(s, at(4, 1))).toBeLessThanOrEqual(dryBank + 0.001)
  expect(delivered).toBeGreaterThan(0)
  build(g, [{ action: 'dig', cell: creek(4) }])
  step(12)
  measureLab('H1', {
    base,
    held,
    over,
    after: depth(),
    bank: dryBank,
    passed,
    delivered,
    out: outgoing.total,
  })
  expect(depth()).toBeLessThan(over)
  expect(outgoing.total).toBeGreaterThan(delivered)
  expect(incoming.total).toBeCloseTo(s.ledger.lakeIn, 4)
  expect(outgoing.total).toBeCloseTo(s.ledger.lakeOut, 4)
})
