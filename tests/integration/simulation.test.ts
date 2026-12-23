import { expect, test, vi } from 'vitest'
import { createGame } from '@/core/state'
import { mulberry32 } from '@/core/random'
import type { GameEvent } from '@/core/types/game'
import { createBuilding } from '@/buildings/factory'
import { DIRECTIONS, rotate } from '@/core/directions'
import { COLS, ROWS } from '@/data/balance'
import { getBuildingAt, inBounds, makeEmptyGrid, setBuildingAt } from '@/world/grid'
import { placeAt } from '@/world/placement'
import { setupStarterFactory } from '@/world/starter'
import { getTankStats } from '@/buildings/tanks'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { stepSimulation } from '@/simulation/step'
import { stepChamber } from '@/simulation/thermal/chamber'
import {
  addEnvHeat,
  getEnvTemp,
  initEnvTempGrid,
  stepEnvironmentTemperature,
} from '@/simulation/environment/temperature'

test('每个工厂独立推进，只通过事件通知外层保存', () => {
  const events: GameEvent[] = []
  const storage = { getItem: vi.fn(() => null), setItem: vi.fn() }
  const a = createGame({ random: mulberry32(1), emit: (e) => events.push(e), storage })
  const b = createGame({ random: mulberry32(1) })
  setupStarterFactory(a, 'F-2026')
  setupStarterFactory(b, 'F-2026')
  expect(a.world.grid).toEqual(b.world.grid)
  expect(a.world.grid).not.toBe(b.world.grid)
  events.length = 0
  a.economy.coins = 0
  a.economy.bailoutTimer = 4.99
  stepSimulation(a, 1 / 30)
  expect(a.economy.coins).toBe(1)
  expect(b.economy.coins).toBe(120)
  expect(b.runtime.beltAnimTime).toBe(0)
  expect(events).toContainEqual({ type: 'save' })
  expect(events.at(-1)).toEqual({ type: 'tick' })
  expect(storage.getItem).not.toHaveBeenCalled()
  expect(storage.setItem).not.toHaveBeenCalled()
  expect(typeof document).toBe('undefined')
})

test('越界、非整数坐标和非法方向不能改写工厂', () => {
  const game = createGame()
  game.world.grid = makeEmptyGrid()
  for (const n of [-1, COLS, NaN, 1.5, Infinity]) {
    expect(inBounds(n, 0)).toBe(false)
    expect(getBuildingAt(game, n, 0)).toBeNull()
    expect(placeAt(game, n, 0, 'belt', 1)).toBe(false)
    expect(() => setBuildingAt(game, n, 0, createBuilding('belt', 2))).toThrow(RangeError)
  }
  expect(placeAt(game, 0, ROWS, 'belt', 0)).toBe(false)
  expect(() => createBuilding('pipe', 4)).toThrow(RangeError)
  for (const dir of DIRECTIONS) expect(rotate(dir, 4)).toBe(dir)
  expect(game.economy.coins).toBe(120)
  expect(game.world.grid.flat().every((b) => b === null)).toBe(true)
})

test('环境扩散只交换相邻格，边界不会跨行传热', () => {
  const game = createGame()
  initEnvTempGrid(game)
  addEnvHeat(game, 0, 0, 100)
  stepEnvironmentTemperature(game, 1 / 30)
  expect(getEnvTemp(game, 0, 0)).toBeLessThan(125)
  expect(getEnvTemp(game, 1, 0)).toBeGreaterThan(25)
  expect(getEnvTemp(game, 1, 0)).toBe(getEnvTemp(game, 0, 1))
  expect(getEnvTemp(game, 1, 1)).toBe(25)
  expect(getEnvTemp(game, COLS - 1, 0)).toBe(25)
  expect(getEnvTemp(game, 0, ROWS - 1)).toBe(25)
})

test('共室烟气受出口纯度门槛约束，拒收后仍在原腔', () => {
  const game = createGame()
  game.world.grid = makeEmptyGrid()
  initEnvTempGrid(game)
  const furnace = createBuilding('furnace', 1)
  furnace.solids.push({ type: 'coal', temp: 25 })
  furnace.gasOutDir = -1
  furnace.gasOutMask = 1 << 2
  furnace.portFilters = { 2: ['co2'] }
  setBuildingAt(game, 2, 2, furnace)
  setBuildingAt(game, 2, 3, createBuilding('vent', 0))
  stepChamber(game, 2, 2, furnace, 1 / 30)
  expect(furnace.chamberTemp).toBeGreaterThan(25)
  expect(furnace.gasOutBuf.co2).toBeGreaterThan(0)
  furnace.gasOutBuf = {}
  furnace.portFilters = { 2: ['steam'] }
  stepChamber(game, 2, 2, furnace, 1 / 30)
  expect(furnace.gasOutBuf.co2).toBeGreaterThan(0)
  stepChamber(game, 2, 2, furnace, 1 / 30)
  expect(furnace.flowWarning).toContain('整股停流')
})

test('储罐和扩展口共用实时容量，读取容量不写回设备', () => {
  const game = createGame()
  game.world.grid = makeEmptyGrid()
  const tank = createBuilding('tank', 1)
  tank.fluids = { water: 2000 }
  setBuildingAt(game, 2, 2, tank)
  setBuildingAt(game, 3, 2, createBuilding('tank_ext', 1))
  const original = structuredClone(tank)
  expect(getTankStats(game, 2, 2).capL).toBe(4000)
  expect(tank).toEqual(original)
  const push = (x: number) => pushFluidToTarget(game, x, 2, 2, { water: 1250 }, 1250, 25)
  expect(push(2)).toBe(1250)
  expect(push(3)).toBe(750)
  expect(tank.fluids.water).toBe(4000)
  setBuildingAt(game, 3, 2, null)
  tank.fluids.water = 1900
  expect(push(2)).toBe(100)
  expect(tank.fluids.water).toBe(2000)
})
