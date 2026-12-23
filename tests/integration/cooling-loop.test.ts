import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { createGame } from '@/core/state'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { stepSimulation } from '@/simulation/step'
import { makeEmptyGrid, setBuildingAt } from '@/world/grid'

// Closed oxygen loops from the simulation audit, run together with the same ambient boundaries.
test('热端散热、冷端连接和负载反馈决定长期制冷效果', () => {
  const game = createGame({ random: () => 0.5 })
  game.world.grid = makeEmptyGrid()
  initEnvTempGrid(game)
  function loop(x: number, y: number, mode: 'one' | 'two' | 'off' | 'bypass' | 'auto') {
    const low = [
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ].map(([dx = 0, dy = 0]) => {
      const pipe = createBuilding('pipe', 1)
      pipe.fluids = { o2: 400 }
      setBuildingAt(game, x + dx, y + dy, pipe)
      return pipe
    })
    const comp = createBuilding('compressor', 1)
    const high = createBuilding('hp_pipe', 1)
    high.fluids = { o2: 1200 }
    const reg = Object.assign(createBuilding('turbine', 2), { expander: true })
    const load = createBuilding('caster', 1)
    load.temp = 25
    setBuildingAt(game, x + 1, y, comp)
    setBuildingAt(game, x + 2, y, high)
    setBuildingAt(game, x + 2, y + 1, reg)
    if (mode !== 'off') {
      setBuildingAt(game, x + 1, y - 1, createBuilding('terminal', 1))
      setBuildingAt(game, x, y - 1, createBuilding('solar', 1))
      setBuildingAt(game, x - 1, y - 1, createBuilding('solar', 1))
    }
    const cooler = () => Object.assign(createBuilding('heat_exchanger', 1), { fluidClosedMask: 15 })
    setBuildingAt(game, x + 3, y, cooler())
    if (mode !== 'one') setBuildingAt(game, x + 2, y - 1, cooler())
    if (mode !== 'bypass') setBuildingAt(game, x + 2, y + 3, createBuilding('heat_pipe', 1))
    setBuildingAt(game, x + 2, y + 4, load)
    if (mode === 'auto')
      comp.control = {
        x: x + 2,
        y: y + 4,
        signal: 'temperature',
        low: 22,
        high: 24,
        above: true,
        running: false,
      }
    return { load, comp, reg, pipes: [high, ...low], lateTemp: 0, earlyFlow: 0, lateFlow: 0 }
  }
  const one = loop(6, 6, 'one'),
    two = loop(22, 6, 'two'),
    off = loop(38, 6, 'off'),
    bypass = loop(6, 22, 'bypass'),
    auto = loop(22, 22, 'auto')
  const loops = [one, two, off, bypass, auto]
  recomputePowerGrid(game)
  for (let i = 0; i < 3600; i++) {
    for (const l of loops) l.load.temp += (l === auto && i < 1800 ? 0.12 : 0.5) / 30
    stepSimulation(game, 1 / 30)
    for (const l of loops) {
      if (i >= 900 && i < 1800) l.earlyFlow += (l.comp.stream?.flow ?? 0) / 900
      if (i >= 2700) {
        l.lateTemp += l.load.temp / 900
        l.lateFlow += (l.comp.stream?.flow ?? 0) / 900
      }
    }
  }
  for (const l of loops) expect(l.pipes.reduce((sum, b) => sum + (b.fluids.o2 ?? 0), 0)).toBeCloseTo(3200, 4)
  expect(two.lateTemp).toBeLessThan(23)
  expect(off.lateTemp).toBeGreaterThan(30)
  expect(off.lateFlow).toBe(0)
  expect(bypass.lateTemp).toBeGreaterThan(off.lateTemp)
  expect(one.lateTemp).toBeGreaterThan(30)
  expect(one.reg.warmSeconds).toBeGreaterThan(2)
  expect(two.reg.warmSeconds).toBe(0)
  expect(auto.earlyFlow).toBeGreaterThan(0)
  expect(auto.lateFlow).toBeGreaterThan(auto.earlyFlow * 1.5)
  expect(auto.lateFlow).toBeLessThan(two.lateFlow)
  expect(auto.lateTemp).toBeGreaterThan(20)
  expect(auto.lateTemp).toBeLessThan(25)
}, 120000)
