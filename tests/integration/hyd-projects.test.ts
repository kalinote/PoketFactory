import { expect, test } from 'vitest'
import { metricSite, drySite } from '../../scripts/metric-sites'
import { startStudy, stopStudy, studyReading, observeStudies } from '@/progression/engineering'
import { serializeGame } from '@/persistence/json/serialize'
import { stepLiquids } from '@/simulation/space/liquid'
import { addLiquid } from '@/simulation/space/matter'
import { sampleAllControls } from '@/simulation/fluid/control'
import { occupiedLevels } from '@/world/space/levels'
import { panelAt, siteOf } from '@/world/space/geometry'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { at, build, place, run, measureLab, sumWater } from './z-helpers'
import { checkpoint } from './experiment'
import { row, siphon } from './hyd-helpers'

test('目标只观察已接收流量，独立取消，不计区内调水、无负载水轮和停泵后的残液', () => {
  const { g, b, target } = row(3, 0, 'hydro_turbine', true)
  const control = row(3, 0, 'hydro_turbine', true)
  const net = startStudy(g, 'intake', [at(4)])!
  const free = startStudy(g, 'gravity', [at(4)])!
  const wheel = startStudy(g, 'wheel', [at(2)])!
  const other = startStudy(g, 'boiler', [at(4)])!
  run(g, 7)
  run(control.g, 7)
  expect(net.done).toBe(true)
  expect(free.done).toBe(true)
  expect(free.liters).toBeGreaterThan(200)
  expect(wheel.done).toBe(false)
  expect(other.done).toBe(false)
  expect(g.economy.coins).toBe(control.g.economy.coins)
  expect({ ...serializeGame(g), studies: undefined }).toEqual({
    ...serializeGame(control.g),
    studies: undefined,
  })
  stopStudy(g, 'boiler')
  const all = startStudy(g, 'intake', [at(), at(4)])!
  place(g, 2, 1, 0, 'terminal')
  place(g, 2, 2, 0, 'intake')
  run(g, 7)
  expect(all.done).toBe(false)
  expect(wheel.done).toBe(true)
  expect(studyReading(wheel)!.load).toBeGreaterThan(0)
  expect(b.type).toBe('hydro_turbine')
  target.opening = 0
  const hold = startStudy(g, 'gravity', [at(4)])!
  run(g, 6)
  expect(hold.done).toBe(false)
  expect(g.progress.studies).toHaveLength(3)
}, 90000)

test('工程目标与历史厂互不干扰 · JSON 和 PF 保留选区与观测量', async () => {
  const { g } = siphon(metricSite())
  const monitor = startStudy(g, 'intake', [at(4), at(4, 1)])!
  const off = startStudy(g, 'flood', [at(), at(1), at(2)])!
  monitor.best = 1.23
  for (const state of await checkpoint(g)) {
    expect(state.progress.studies).toEqual([off, monitor])
    stopStudy(state, 'intake')
    stopStudy(state, 'flood')
    expect(state.progress.studies).toBeUndefined()
    expect(state.progress.stageIndex).toBe(g.progress.stageIndex)
  }
})

test('H5 实际来水切档触发闸门，再改被动溢洪，超限定位到进水保护格', { timeout: 180000 }, () => {
  const g = drySite(),
    w = g.world,
    s = w.space
  const a = at(0, 0, -1),
    b = at(1, 0, -1),
    c = at(2, 0, -1)
  build(g, [
    ...[a, b, c].map((cell) => ({ action: 'dig' as const, cell })),
    {
      action: 'panel',
      cell: a,
      dir: 1,
      material: 'iron',
      fitting: 'valve',
      height: 0.5,
      span: 1,
      opening: 0,
    },
  ])
  const gate = panelAt(s, a, 1)!
  const inlet = {
    kind: 'spring' as const,
    xy: at(),
    level: 0.1,
    limit: 80,
    total: 0,
    heat: 0,
    stock: {},
    fractions: { water: 1 },
    temp: 25,
  }
  s.hydrology!.boundaries.push(inlet, {
    ...inlet,
    kind: 'outflow',
    level: -1,
    xy: at(2),
    limit: 1600,
    stock: {},
  })
  const pos = siteOf(a)
  gate.control = {
    x: pos.x,
    y: pos.y,
    probe: { z: -1, kind: 'cell' },
    signal: 'depth',
    low: 0.24,
    high: 0.65,
    above: true,
    running: false,
  }
  build(g, [
    { action: 'dig', cell: at(0, 1, -1) },
    { action: 'dig', cell: at(1, 1, -1) },
    ...[0, 1].map((x) => ({
      action: 'panel' as const,
      cell: at(x, 1, -1),
      dir: 0 as const,
      material: 'iron' as const,
      fitting: 'wall' as const,
    })),
  ])
  place(g, 0, 1, -1, 'terminal')
  place(g, 1, 1, -1, 'solar')
  const worlds = occupiedLevels(w)
  const actions: number[] = []
  let time = 0
  function advance(seconds: number) {
    for (let i = 0; i < 30 * seconds; i++) {
      time += 1 / 30
      s.meters = []
      const was = gate.control?.running
      sampleAllControls(g, worlds, 1 / 30)
      if (gate.control && was !== gate.control.running) {
        if (gate.control.running) expect(gate.signalValue!).toBeGreaterThanOrEqual(0.65)
        else expect(gate.signalValue!).toBeLessThanOrEqual(0.24)
        actions.push(time)
      }
      stepLiquids(g, 1 / 30)
      observeStudies(g, 1 / 30)
    }
  }
  recomputePowerGrid({ ...g, world: worlds.find((w) => w.level === -1)! })
  addLiquid(s, a, { water: 550 }, 25)
  for (let cycle = 0; cycle < 2; cycle++) {
    inlet.limit = 240
    advance(5)
    inlet.limit = 5
    advance(13)
  }
  measureLab('H5 switches', {
    count: actions.length,
    first: actions[0],
    last: actions.at(-1),
    opening: gate.opening,
  })
  expect(actions.length).toBeGreaterThanOrEqual(4)
  expect(actions.every((t, i) => !i || t - actions[i - 1]! > 1)).toBe(true)
  gate.control = undefined
  gate.height = 0.6
  gate.span = 0.8
  gate.opening = 1
  const protectedCell = at(0, -1)
  const monitor = startStudy(g, 'flood', [a, b, protectedCell])!
  advance(4)
  inlet.limit = 80
  advance(25)
  measureLab('H5 passive', {
    seconds: monitor.seconds,
    inlet: studyReading(monitor)?.flow,
    exit: studyReading(monitor)?.out,
  })
  expect(monitor.done).toBe(true)
  expect(sumWater(g)).toBeCloseTo(550 + s.ledger.lakeIn - s.ledger.lakeOut, 2)
  // Reduce available discharge below supply. The actual receiving cell
  // is marked as threatened only after liquid crosses its boundary.
  gate.opening = 0.001
  inlet.level = 0.75
  inlet.limit = 1800
  advance(12)
  measureLab('H5 overflow', {
    inlet: studyReading(monitor)?.flow,
    exit: studyReading(monitor)?.out,
    flooded: s.liquids.get(protectedCell)?.liters,
  })
  expect(studyReading(monitor)?.status).toContain('保护区进水')
  expect(studyReading(monitor)?.focus).toBe(protectedCell)
})
