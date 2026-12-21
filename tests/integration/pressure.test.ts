import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import { createBuilding } from '@/buildings/factory'
import { setPortFilterList } from '@/buildings/ports'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { propagatePressure, updatePressure } from '@/simulation/fluid/pressure'
import { makeEmptyGrid, setBuildingAt } from '@/world/grid'

function emptyWorld() {
  const game = createGame()
  game.world.grid = makeEmptyGrid()
  initEnvTempGrid(game)
  return game
}

test('开盖泄压按比例排出气体，保留液位和固体', () => {
  const game = emptyWorld()
  const tank = createBuilding('tank', 1)
  tank.ventOpen = true
  tank.fluids = { water: 1000, o2: 2400, co2: 800 }
  tank.solids = [{ type: 'copper_ore', temp: 25 }]
  setBuildingAt(game, 1, 1, tank)
  updatePressure(game, 1 / 30)
  expect(tank.ventingNow).toBe(true)
  expect(tank.fluids.water).toBe(1000)
  expect(tank.fluids.o2).toBeLessThan(2400)
  expect(tank.fluids.o2).toBeCloseTo(3 * (tank.fluids.co2 ?? 0), 9)
  expect(tank.solids).toHaveLength(1)
  expect(tank.liqHead).toBe(1.1)
  expect(tank.gasPress).toBeGreaterThan(0)
  expect(tank.pressure).toBeCloseTo(tank.gasPress + 1.1, 2)
})

test('储罐反应只扣一次原料，并按进度分批释放产物', () => {
  const game = emptyWorld()
  const tank = createBuilding('tank', 1)
  tank.fluids = { water: 3, so2: 400, o2: 200 }
  setBuildingAt(game, 4, 2, tank)
  updatePressure(game, 0.5)
  expect(tank.activeRuleId).toBe('sulfuric_acid_synthesis')
  expect(tank.fluids).toEqual({ water: 1.5, h2so4: 0.4 })
  expect(tank.progress).toBeCloseTo(0.25, 9)
  for (let i = 0; i < 3; i++) updatePressure(game, 0.5)
  expect(tank.activeRuleId).toBeNull()
  expect(tank.progress).toBe(0)
  expect(tank.fluids).toEqual({ water: 1.5, h2so4: 1.6 })
})

test('固体从底部接口输出，白名单优先，其余端口接收未指定的物品', () => {
  const game = emptyWorld()
  const tank = createBuilding('tank', 1)
  tank.outputQueue = [
    { type: 'gear', temp: 80 },
    { type: 'copper_ingot', temp: 60 },
    { type: 'iron_ingot', temp: 45 },
  ]
  setBuildingAt(game, 4, 4, tank)
  const above = createBuilding('storage', 0)
  const east = createBuilding('storage', 1)
  const south = createBuilding('storage', 2)
  setBuildingAt(game, 4, 3, above)
  setBuildingAt(game, 5, 4, east)
  setBuildingAt(game, 4, 5, south)
  tank.topPortMask = 1
  setPortFilterList(tank, 2, ['gear'])
  updatePressure(game, 1 / 30)
  expect(above.items).toHaveLength(0)
  expect(east.items).toMatchObject([{ type: 'copper_ingot', temp: 60 }])
  expect(south.items).toMatchObject([{ type: 'gear', temp: 80 }])
  expect(tank.outputQueue).toEqual([{ type: 'iron_ingot', temp: 45 }])
})

test('管内水和蒸汽往返相变，保留 v1 体积换算', () => {
  const game = emptyWorld()
  const pipe = createBuilding('pipe', 0)
  pipe.temp = 200
  pipe.fluids = { water: 0.4 }
  setBuildingAt(game, 2, 2, pipe)
  updatePressure(game, 1 / 30)
  expect(pipe.fluidType).toBe('steam')
  expect(pipe.volL).toBeCloseTo(0.4 * 1358.7, 9)
  pipe.temp = 25
  updatePressure(game, 1 / 30)
  expect(pipe.fluidType).toBe('water')
  expect(pipe.volL).toBeCloseTo(0.4, 5)
})

test('液体压力沿充满的同级管网传播，受阀门方向、开关和耐压等级限制', () => {
  const game = emptyWorld()
  const source = createBuilding('pipe', 1)
  const valve = createBuilding('valve', 1)
  const output = createBuilding('pipe', 1)
  const high = createBuilding('hp_pipe', 1)
  for (const [x, pipe] of [source, valve, output, high].entries()) {
    pipe.fluids = { water: 100 }
    setBuildingAt(game, x, 2, pipe)
  }
  const run = () => {
    updatePressure(game, 1 / 30)
    source.pressure = 8
    propagatePressure(game, [{ x: 0, y: 2 }])
    return output.pressure
  }
  valve.open = false
  expect(run()).toBe(1.5)
  valve.open = true
  valve.dir = 3
  expect(run()).toBe(1.5)
  valve.dir = 1
  expect(run()).toBe(8)
  expect(high.pressure).toBe(1.5)
})
