import { startStudy, studyReading } from '@/progression/engineering'
import { test, expect } from 'vitest'
import { drySite } from '../../scripts/metric-sites'
import { at, boilerLab, place, build, measureLab, inlet, run, injectWater } from './z-helpers'
import { shell } from '@/world/space/edit'
import { buildingAt, liquidAt, siteOf, UP, panelAt } from '@/world/space/geometry'
import { stepSimulation } from '@/simulation/step'
import { bindProbe } from '@/simulation/fluid/probes'
import { CELL_L } from '@/data/scale'
import { atLevel } from '@/world/space/levels'

test('H6 米制锅炉跨层自动补给 · 带载两分钟、断水十秒、耗尽及复供', { timeout: 600000 }, () => {
  const g = boilerLab(18, true, 0, drySite()),
    s = g.world.space
  build(g, [
    ...shell(at(-3, 0, 1), 1, 1, 1).filter((p) => p.dir !== UP),
    { action: 'panel', cell: at(-3, 0, 1), dir: 1, material: 'iron', fitting: 'pipe' },
    ...[-2, -1].map((x) => ({
      action: 'panel' as const,
      cell: at(x, 0, 1),
      dir: 5 as const,
      material: 'iron' as const,
      fitting: x === -2 ? ('pipe' as const) : ('wall' as const),
    })),
    { action: 'panel', cell: at(-2, 1, 1), dir: 5, material: 'iron', fitting: 'wall' },
    { action: 'panel', cell: at(-3, 1, 1), dir: 5, material: 'iron', fitting: 'wall' },
    { ...inlet, opening: 0.012 },
  ])
  const supply = at(-3, 0, 1)
  injectWater(g, supply, 1050, 25, 10)
  place(g, -2, 0, 1, 'pipe')
  place(g, -2, 0, 0, 'pipe')
  const valve = place(g, -1, 0, 0, 'valve', 1)
  const pump = place(g, -3, 0, 1, 'pump', 1)
  place(g, -2, 1, 1, 'terminal')
  place(g, -3, 1, 1, 'solar')
  const turbine = buildingAt(g.world, at(1, 0, 2)),
    load = buildingAt(g.world, at(1, 1, 2))
  if (
    valve.type !== 'valve' ||
    pump.type !== 'pump' ||
    turbine?.type !== 'turbine' ||
    load?.type !== 'intake'
  )
    throw Error()
  expect(valve.dir).toBe(1)
  const pos = siteOf(at())
  const probe = bindProbe(g, { ...pos, kind: 'cell' })
  for (const device of [pump, valve])
    device.control = {
      probe,
      x: pos.x,
      y: pos.y,
      signal: 'depth',
      low: 0.007,
      high: 0.01,
      above: false,
      running: true,
    }
  const entrance = panelAt(s, at(), 3)!
  const view = atLevel(g, 2)
  const cycle = (seconds: number) => {
    const steam = s.ledger.steamOut,
      feed = s.ledger.pipeIn
    let min = Infinity,
      max = 0,
      used = 0
    for (let tick = 0; tick < seconds * 30; tick++) {
      stepSimulation(view, 1 / 30)
      min = Math.min(min, liquidAt(s, at()))
      max = Math.max(max, liquidAt(s, at()))
      used += (load.powerRatio * 10) / (seconds * 30)
    }
    const result = {
      min,
      max,
      used,
      steam: s.ledger.steamOut - steam,
      feed: s.ledger.pipeIn - feed,
      water: liquidAt(s, at()),
      changes: pump.control?.changes,
      pump: pump.lastWaterLS,
    }
    measureLab('H6 ' + seconds, result)
    return result
  }
  cycle(110)
  const job = startStudy(g, 'boiler', [at()], 0.005, 0.012)!
  const normal = cycle(55)
  expect(job.dry).toBe(false)
  expect(job.recovered).toBe(false)
  entrance.opening = 0
  const cut = cycle(10)
  expect(job.dry).toBe(true)
  expect(job.recovered).toBe(false)
  entrance.opening = 0.012
  const restored = cycle(55)
  expect(pump.signalValue).toBeCloseTo(liquidAt(s, at()) / CELL_L, 3)
  expect(normal.steam).toBeGreaterThan(0)
  if (process.env.Z_METRICS) console.info('H6 目标', job, studyReading(job))
  expect(job.best).toBeCloseTo(120, 1)
  expect(job.recovered).toBe(true)
  expect(job.done).toBe(true)
  expect(normal.feed).toBeGreaterThan(0)
  expect(normal.changes!).toBeGreaterThan(1)
  expect(cut.min).toBeGreaterThan(0)
  expect(cut.feed).toBe(0)
  expect(cut.used).toBeGreaterThan(0)
  expect(restored.used).toBeGreaterThan(0)
  expect(restored.feed).toBeGreaterThan(0)
  entrance.opening = 0
  run(view, 110)
  const dry = cycle(6)
  expect(dry.water).toBeLessThan(0.01)
  expect(turbine.genKW).toBe(0)
  entrance.opening = 0.012
  const restart = cycle(65)
  expect(restart.feed).toBeGreaterThan(0)
  expect(restart.steam).toBeGreaterThan(0)
  expect(turbine.genKW).toBeGreaterThan(0)
})
