import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { createGame } from '@/core/state'
import { AMBIENT_TEMP, VENT_RATE_SLS } from '@/data/balance'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { solveConduction } from '@/simulation/thermal/conduction'
import { makeEmptyGrid, setBuildingAt } from '@/world/grid'

function emptyWorld() {
  const game = createGame()
  game.world.grid = makeEmptyGrid()
  initEnvTempGrid(game)
  return game
}

test('两端重复发现同一条导热边时只计算一次，任意一端关口都会隔断', () => {
  function run(both: boolean, closed: boolean) {
    const game = emptyWorld()
    const a = createBuilding('heat_pipe', 0)
    const b = createBuilding('heat_pipe', 0)
    a.temp = 450
    b.temp = AMBIENT_TEMP
    if (closed) b.closedMask = 1 << 3
    setBuildingAt(game, 1, 1, a)
    setBuildingAt(game, 2, 1, b)
    const edges = [{ x: 1, y: 1, b: a }]
    if (both) edges.push({ x: 2, y: 1, b })
    solveConduction(game, edges, 1 / 30)
    return [a.temp, b.temp, a.heatFlowDir] as const
  }
  const open = run(true, false)
  expect(open).toEqual(run(false, false))
  expect(open[1]).toBeGreaterThan(AMBIENT_TEMP)
  expect(open[2]).toBe(1)
  const closed = run(true, true)
  expect(closed[1]).toBe(AMBIENT_TEMP)
  expect(closed[2]).toBe(-1)
})

test('通过储罐扩展块导热与直接连接罐体等效，空管不吸热', () => {
  function run(extended: boolean) {
    const game = emptyWorld()
    const pipe = createBuilding('heat_pipe', 0)
    const empty = createBuilding('pipe', 0)
    const tank = createBuilding('tank', 0)
    pipe.temp = 320
    tank.fluids = { water: 25 }
    tank.volL = 25
    setBuildingAt(game, 2, 2, pipe)
    setBuildingAt(game, 2, 1, empty)
    if (extended) setBuildingAt(game, 3, 2, createBuilding('tank_ext', 0))
    setBuildingAt(game, extended ? 4 : 3, 2, tank)
    solveConduction(game, [{ x: 2, y: 2, b: pipe }], 1 / 30)
    expect(empty.temp).toBe(AMBIENT_TEMP)
    expect(tank.temp).toBeGreaterThan(AMBIENT_TEMP)
    return [pipe.temp, tank.temp]
  }
  expect(run(true)).toEqual(run(false))
})

test('换热器先按比例排气，再冷却。关闭流体口时仍可换热', () => {
  const game = emptyWorld()
  const hx = createBuilding('heat_exchanger', 0)
  const vent = createBuilding('vent', 3)
  hx.fluids = { o2: 100, co2: 300 }
  hx.temp = 235
  hx.fluidClosedMask = 0
  setBuildingAt(game, 2, 1, hx)
  setBuildingAt(game, 3, 1, vent)
  const conduits = [{ x: 2, y: 1, b: hx }]
  solveConduction(game, conduits, 1 / 30)
  expect(vent.ventRate).toBeCloseTo(VENT_RATE_SLS, 9)
  const left = 400 - VENT_RATE_SLS / 30
  expect(hx.volL).toBeCloseTo(left, 9)
  expect(hx.fluids.o2).toBeCloseTo(left / 4, 9)
  const t = hx.temp
  expect(t).toBeLessThan(235)
  hx.fluidClosedMask = 1 << 1
  solveConduction(game, conduits, 1 / 30)
  expect(hx.temp).toBeLessThan(t)
  expect(hx.volL).toBeCloseTo(left, 9)
})
