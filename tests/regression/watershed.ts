// npm run verify:watershed. Independently balance the actual parcels and
// the source/sink meters of an open river, a channel, a pool and closed lakes.
import { AREA } from '@/data/atmosphere'
import { expect, test } from 'vitest'
import type { Amounts } from '@/core/types/material'
import { stepSimulation } from '@/simulation/step'
import { fluidEnthalpy } from '@/simulation/fluid/balance'
import { addAmounts } from '@/simulation/fluid/liquids'
import { columnAt } from '@/world/space/surface'
import { siteOf, cellId, liquidAt } from '@/world/space/geometry'
import { pumpWater } from '@/simulation/fluid/pump'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { addLiquid, pumpSample } from '@/simulation/space/matter'
import { stepLiquids } from '@/simulation/space/liquid'
import { stepMedia } from '@/simulation/environment/media'
import { build, place } from '../../scripts/z-labs'
import { drySite, metricSite } from '../../scripts/metric-sites'
import { river, earthworks } from '../../scripts/watershed-sites'

function simulate(metric: boolean, hz: number, reverse = false) {
  const g = metric ? metricSite() : river()
  earthworks(g)
  const w = g.world,
    s = w.space,
    h = s.hydrology!
  if (metric) {
    expect(h.boundaries.map((b) => b.limit).sort((a, b) => a - b)).toEqual([495, 900])
  }
  if (reverse) {
    s.liquids = new Map([...s.liquids].reverse())
    s.changed = new Set([...s.changed].reverse())
    h.beds = new Map([...h.beds].reverse())
    h.boundaries.reverse()
  }
  let max = 0
  const previous = h.boundaries.map((b) => b.total)
  const started = performance.now()
  for (let i = 0; i < 600 * hz; i++) {
    stepSimulation(g, 1 / hz)
    for (const [j, b] of h.boundaries.entries()) {
      const rate = (b.total - previous[j]!) * hz
      if (rate < 0 || rate > b.limit + 1e-6) throw Error(`${i} ${b.kind}: ${rate}`)
      previous[j] = b.total
    }
    if ((i + 1) % (hz * 60)) continue
    const stock: Amounts = {}
    let energy = 0
    for (const cell of s.liquids.values())
      for (const l of cell.layers) {
        addAmounts(stock, l.fluids)
        energy += fluidEnthalpy(l.fluids, l.temp)
      }
    const source = { ...h.initial }
    const drained: Amounts = {}
    let expected = h.initialHeat
    for (const b of h.boundaries) {
      const out = b.kind === 'outflow'
      addAmounts(out ? drained : source, b.stock)
      expected += out ? -b.heat : b.heat
    }
    for (const key of new Set([...Object.keys(stock), ...Object.keys(source), ...Object.keys(drained)])) {
      const residual = Math.abs((stock[key] ?? 0) + (drained[key] ?? 0) - (source[key] ?? 0))
      max = Math.max(max, residual)
      expect(residual).toBeLessThanOrEqual(Math.max(0.001, (source[key] ?? 0) * 0.0001))
    }
    expect(Math.abs(energy - expected)).toBeLessThanOrEqual(Math.max(0.001, Math.abs(expected) * 1e-6))
    expect(s.deposits.size).toBe(0)
    expect(s.ledger.vaporized + s.ledger.condensed).toBe(0)
    expect(s.materials.in).toEqual(h.boundaries.find((b) => b.kind === 'headwater')!.stock)
    expect(s.materials.out).toEqual(h.boundaries.find((b) => b.kind === 'outflow')!.stock)
  }
  const depths = Array.from(new Set([...h.beds.keys(), ...[...s.changed].map((id) => id % AREA)]))
    .sort((a, b) => a - b)
    .map((xy) => {
      const { x, y } = siteOf(xy)
      return columnAt(w, x, y).depth
    })
  const ms = performance.now() - started
  console.log(
    JSON.stringify({
      scale: s.scale,
      hz,
      reverse,
      seconds: 600,
      elapsedMs: Math.round(ms),
      liquidCells: s.liquids.size,
      initial: h.initial,
      maxResidualLiters: max,
      pondDepth: columnAt(w, 26, 31).depth,
      inputs: s.materials.in,
      outputs: s.materials.out,
      importedHeat: s.ledger.carriedIn,
      exportedHeat: s.ledger.carriedOut,
    }),
  )
  return depths
}

test.each([true, false])(
  'A6 河湖及人工水池 · 600 秒收支、热量、步长和遍历次序 · 米制 %s',
  { timeout: 1800000 },
  (metric) => {
    const a = simulate(metric, 30)
    for (const b of [simulate(metric, 60), simulate(metric, 30, true)]) {
      expect(b.length).toBe(a.length)
      const diff = Math.max(...b.map((v, i) => Math.abs(v - a[i]!)))
      console.log('最大液位差', diff)
      expect(diff).toBeLessThanOrEqual(0.02)
    }
  },
)

// Meter actual pump outputs into independent empty receivers. No pipes
// feed the reach back. A dry strip separates the control lake from the reach.
function drawdown(hz: number, reverse = false) {
  const g = drySite(),
    w = g.world,
    s = w.space,
    h = s.hydrology!
  const cells = Array.from({ length: 6 }, (_, i) => cellId(0, 6 + i, -1))
  const lake = cellId(3, 8, -1)
  build(
    g,
    [...cells, lake].map((cell) => ({ action: 'dig', cell })),
  )
  const initial = 6 * 1800
  for (const id of cells) addLiquid(s, id, { water: 1800 }, 25)
  addLiquid(s, lake, { water: 1125 }, 25)
  const inlet = {
    kind: 'headwater' as const,
    xy: cellId(0, 8, 0),
    level: 0,
    limit: 900,
    temp: 25,
    fractions: { water: 1 },
    heat: 0,
    total: 0,
    stock: {},
  }
  h.boundaries.push(inlet)
  const rigs = cells.map((_, i) => {
    const pump = place(g, -14, i - 14, 0, 'pump')
    const receiver = place(g, -13, i - 14, 0, 'pipe')
    if (pump.type !== 'pump' || receiver.type !== 'pipe') throw Error('水泵/接收管安装失败')
    return { pump, receiver }
  })
  // Placement rebuilds the grid. Fix the test supply after all outlets exist.
  for (const { pump } of rigs) {
    pump.powerRatio = 1
    pump.powered = true
  }
  if (reverse) {
    s.liquids = new Map([...s.liquids].reverse())
    s.changed = new Set([...s.changed].reverse())
    rigs.reverse()
  }
  let last = 0,
    pumped = 0,
    peak = 0,
    maxResidual = 0,
    energy = 0,
    disabled = 0
  const dt = 1 / hz
  for (let i = 0; i < 600 * hz; i++) {
    // Six pumps demand 1,200 L/s. Cut the inlet for a minute, then
    // restore it, stop all pumps and observe the recovery of the reach.
    if (i === 300 * hz) {
      inlet.limit = 0
      disabled = inlet.total
    }
    if (i === 360 * hz) {
      expect(inlet.total).toBe(disabled)
      inlet.limit = 900
    }
    if (i === 540 * hz) for (const { pump } of rigs) pump.powered = false
    const available =
      i >= 300 * hz && i < 360 * hz
        ? cells.map((id) => pumpSample(w, id % AREA).sample?.available ?? 0)
        : undefined
    pumpWater(g, dt)
    let out = 0
    for (const { receiver, pump } of rigs) {
      const n = receiver.fluids.water ?? 0
      if (n > 200 * dt + 1e-8 || Math.abs((pump.lastWaterLS ?? 0) * dt - n) > 1e-8)
        throw Error('接收管与泵流量不符')
      out += n
      energy += fluidEnthalpy(receiver.fluids, receiver.temp)
      receiver.fluids = {}
      syncLegacyFluidFields(receiver)
    }
    if (i >= 540 * hz && out > 1e-8) throw Error('断电仍有流量')
    if (available && out > available.reduce((n, l) => n + Math.min(200 * dt, l), 0) + 1e-7)
      throw Error('泵抽取超过水面可用量')
    if (i + 1 === 360 * hz)
      for (const id of cells) {
        expect(liquidAt(s, id)).toBeLessThanOrEqual(225)
        expect(pumpSample(w, id % AREA).sample).toBeUndefined()
      }
    peak = Math.max(peak, out * hz)
    pumped += out
    stepLiquids(g, dt)
    stepMedia(g, dt)
    const change = inlet.total - last
    if (change < 0 || change > inlet.limit * dt + 1e-7) throw Error('河源超出限额')
    last = inlet.total
    if ((i + 1) % (hz * 60)) continue
    const stock = cells.reduce((n, id) => n + liquidAt(s, id), 0)
    const residual = Math.abs(stock + pumped - initial - inlet.total)
    maxResidual = Math.max(maxResidual, residual)
    expect(residual).toBeLessThan(0.001)
    expect(liquidAt(s, lake)).toBeCloseTo(1125, 7)
    expect(pumped).toBeCloseTo(s.ledger.pipeOut, 5)
    expect(inlet.total).toBe(s.ledger.lakeIn)
    const expected = fluidEnthalpy({ water: initial }, 25) + inlet.heat + s.ledger.pumpHeat
    expect(Math.abs(expected - energy - fluidEnthalpy({ water: stock }, 25))).toBeLessThanOrEqual(
      Math.max(0.001, Math.abs(expected) * 1e-6),
    )
    if (i + 1 === 300 * hz) {
      expect(pumped / 300).toBeGreaterThan(0)
      expect(pumped / 300).toBeLessThan(900 + initial / 300)
    }
  }
  expect(peak).toBeCloseTo(1200, 6)
  const levels = cells.map((id) => liquidAt(s, id) / 2250)
  console.log(
    'A6 六泵',
    JSON.stringify({ hz, reverse, peak, maxResidual, pumped, input: inlet.total, levels }),
  )
  return levels
}

test('A6 六泵有限河源、断供、复供与停机 · 600 秒', { timeout: 1800000 }, () => {
  const a = drawdown(30)
  for (const b of [drawdown(60), drawdown(30, true)])
    expect(Math.max(...b.map((v, i) => Math.abs(v - a[i]!)))).toBeLessThanOrEqual(0.02)
})
