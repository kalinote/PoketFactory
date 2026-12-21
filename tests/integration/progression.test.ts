import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import { createBuilding } from '@/buildings/factory'
import { setupStarterFactory } from '@/world/starter'
import { makeEmptyGrid, setBuildingAt } from '@/world/grid'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { getMissionPower } from '@/progression/power'
import { deliverItem } from '@/progression/delivery'
import {
  deliverFluidToHub,
  getStageSummary,
  recordStageSolidDelivery,
  tickStageSteadyGoals,
} from '@/progression/stages'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'

function factory(index: number) {
  const game = createGame()
  game.world.grid = makeEmptyGrid()
  game.progress.stageIndex = index
  return game
}

function send(game: ReturnType<typeof createGame>, item: string, count: number) {
  for (let i = 0; i < count; i++) recordStageSolidDelivery(game, item)
}

test('初始铁矿和额外太阳能不能跳过铜矿教学', () => {
  const game = factory(0)
  setBuildingAt(game, 1, 1, createBuilding('terminal', 0))
  setBuildingAt(game, 2, 1, createBuilding('miner', 0))
  setBuildingAt(game, 3, 1, createBuilding('solar', 0))
  setBuildingAt(game, 30, 1, createBuilding('solar', 0))
  recomputePowerGrid(game)
  send(game, 'iron_ore', 10)
  tickStageSteadyGoals(game, 10)
  expect(getMissionPower(game).supply).toBe(25)
  expect(game.progress.stageProg.s1_power).toBeUndefined()
  setBuildingAt(game, 4, 1, createBuilding('solar', 0))
  recomputePowerGrid(game)
  tickStageSteadyGoals(game, 8)
  expect(game.progress.stageIndex).toBe(0)
  send(game, 'copper_ore', 6)
  expect(game.progress.stageIndex).toBe(1)
})

test('稳态只计持续带载的电网，跨网太阳能总计封顶', () => {
  const game = factory(0)
  for (const x of [1, 25]) {
    setBuildingAt(game, x, 1, createBuilding('terminal', 0))
    for (let i = 1; i <= 3; i++) setBuildingAt(game, x + i, 1, createBuilding('solar', 0))
  }
  recomputePowerGrid(game)
  expect(getMissionPower(game).supply).toBe(0)
  for (const x of [1, 25]) setBuildingAt(game, x, 2, createBuilding('miner', 0))
  recomputePowerGrid(game)
  expect(game.world.powerState.totalSupply).toBe(150)
  expect(getMissionPower(game).supply).toBe(100)
  tickStageSteadyGoals(game, 7)
  expect(game.progress.stageProg.s1_power).toBe(7)
  for (const x of [1, 25])
    for (let i = 1; i <= 2; i++) setBuildingAt(game, x + i, 2, createBuilding('assembler', 0))
  recomputePowerGrid(game)
  tickStageSteadyGoals(game, 1)
  expect(game.progress.stageProg.s1_power).toBe(0)
})

test('普通组装齿轮不能充当铸件，罐装交付只结算收入', () => {
  const game = factory(3)
  send(game, 'gear', 12)
  expect(game.progress.stageProg).toEqual({})
  game.progress.stageIndex = 2
  deliverItem(game, 'canister', 0, 0, { kind: 'canister', fluids: { h2: 3000 } })
  expect(game.economy.deliveredFluids.h2).toBe(3000)
  expect(game.progress.stageProg).toEqual({})
  deliverFluidToHub(game, { h2: 3000 }, 3000, 0, 0)
  expect(game.progress.stageProg.s3_h2).toBe(3000)
})

test('集中交付只能完成一段，断供重计，PF 读档后继续当前段', async () => {
  const game = createGame()
  setupStarterFactory(game, 'F-2026')
  game.progress.stageIndex = 1
  send(game, 'iron_ingot', 20)
  tickStageSteadyGoals(game, 15)
  expect(game.progress.stageProg.s2_iron_rate).toBe(1)
  tickStageSteadyGoals(game, 15)
  expect(getStageSummary(game).doneCount).toBe(0)
  send(game, 'copper_ingot', 6)
  send(game, 'iron_ingot', 2)
  tickStageSteadyGoals(game, 5)
  const code = await encodeSaveString(game)
  const loaded = createGame()
  await decodeAndApplySaveString(loaded, code)
  send(loaded, 'iron_ingot', 1)
  tickStageSteadyGoals(loaded, 10)
  expect(loaded.progress.stageProg.s2_iron_rate).toBe(1)
  for (let i = 0; i < 2; i++) {
    send(loaded, 'iron_ingot', 3)
    tickStageSteadyGoals(loaded, 15)
  }
  expect(loaded.progress.stageIndex).toBe(2)
})

test('终局必须连续交付核心，额外可选项不能替代必做项', () => {
  const game = factory(5)
  game.progress.stageProg = { s6_loaded: 20, s6_ch3oh: 35 }
  deliverFluidToHub(game, { h2: 6000, o2: 6000 }, 12000, 0, 0)
  expect(getStageSummary(game)).toMatchObject({ doneCount: 2, focusGoal: { id: 's6_core_rate' } })
  for (let i = 0; i < 5; i++) {
    send(game, 'core', 2)
    tickStageSteadyGoals(game, 20)
  }
  expect(game.progress.stageIndex).toBe(6)
})

test('终局电力须同时满足发电量与设备负载', () => {
  const game = factory(5)
  setBuildingAt(game, 5, 5, createBuilding('terminal', 0))
  for (let x = 2; x < 8; x++) {
    const generator = createBuilding('coal_gen', 0)
    generator.burning = true
    setBuildingAt(game, x, 4, generator)
  }
  setBuildingAt(game, 5, 6, createBuilding('assembler', 0))
  recomputePowerGrid(game)
  tickStageSteadyGoals(game, 20)
  expect(game.progress.stageProg.s6_loaded).toBeUndefined()
  for (let x = 3; x <= 7; x++) {
    for (let y = 6; y <= 7; y++) setBuildingAt(game, x, y, createBuilding('assembler', 0))
  }
  recomputePowerGrid(game)
  expect(getMissionPower(game)).toMatchObject({ supply: 480, load: 350 })
  tickStageSteadyGoals(game, 20)
  expect(game.progress.stageProg.s6_loaded).toBe(20)
})

test('电路板按模拟步长连续四段后结算', () => {
  const game = factory(2)
  for (let i = 0; i < 4; i++) {
    send(game, 'circuit', 3)
    for (let step = 0; step < 600; step++) tickStageSteadyGoals(game, 1 / 30)
  }
  expect(game.progress.stageProg.s3_board_rate).toBe(4)
})
