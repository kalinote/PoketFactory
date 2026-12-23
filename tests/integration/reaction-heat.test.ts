import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { createGame } from '@/core/state'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { stepChamber } from '@/simulation/thermal/chamber'
import { solveConduction } from '@/simulation/thermal/conduction'
import { stepSimulation } from '@/simulation/step'
import { reactorCapacity } from '@/simulation/thermal/process'
import { stepTankReaction } from '@/simulation/fluid/tankReactions'
import { getBuildingAt, makeEmptyGrid, setBuildingAt } from '@/world/grid'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { setupStarterFactory } from '@/world/starter'

const dt = 1 / 30
function world() {
  const game = createGame()
  game.world.grid = makeEmptyGrid()
  initEnvTempGrid(game)
  return game
}
function furnace(game: ReturnType<typeof createGame>, x: number, gas: 'co' | 'h2', temp: number) {
  const b = createBuilding('smelter', 0)
  b.targetTempC = 0
  b.chamberTemp = temp
  b.solids = [{ type: 'iron_ore', temp }]
  b.gasesIn = { [gas]: 430 }
  b.gasOutDir = 2
  b.gasOutMask = 4
  setBuildingAt(game, x, 8, b)
  return b
}
test('预扣物料仍计入热容，重载和扩容减弱同批反应的升温和降温', () => {
  for (const gas of ['h2', 'co'] as const) {
    const game = world()
    const light = furnace(game, 8, gas, 750)
    const heavy = furnace(game, 11, gas, 750)
    heavy.solids.push({ type: 'iron_ore', temp: 750 })
    const initial = reactorCapacity(light, 0)
    expect(reactorCapacity(light, 1)).toBeGreaterThan(initial)
    for (const x of [8, 11]) {
      const b = x === 8 ? light : heavy
      stepChamber(game, x, 8, b, dt)
      expect(b.activeRuleId).toBe(gas === 'co' ? 'iron_smelting' : 'iron_h2_reduction')
    }
    expect(light.thermal?.capacity).toBe(initial)
    const sign = gas === 'co' ? 1 : -1
    expect(sign * (light.thermal?.reaction ?? 0)).toBeGreaterThan(sign * (heavy.thermal?.reaction ?? 0))
    expect(sign * (heavy.thermal?.reaction ?? 0)).toBeGreaterThan(0)
    expect(light.solids).toHaveLength(0)
    expect(reactorCapacity(light, 0)).toBeGreaterThan(450)
  }
})

test('失温期间无新增产物，二进制读档后补热续做且只出一份铁锭', async () => {
  const game = createGame()
  setupStarterFactory(game, 'F-2026')
  const b = furnace(game, 8, 'h2', 750)
  for (let i = 0; i < 9; i++) stepChamber(game, 8, 8, b, dt)
  b.chamberTemp = 300
  const progress = b.progress
  const steam = b.gasOutBuf.steam
  for (let i = 0; i < 60; i++) stepChamber(game, 8, 8, b, dt)
  expect(b.progress).toBeCloseTo(0.2)
  expect(b.progress).toBe(progress)
  expect(b.gasOutBuf.steam).toBe(steam)
  expect(b.thermal?.limit).toBe('cold')
  expect(b.outputQueue).toHaveLength(0)
  const restored = createGame()
  await decodeAndApplySaveString(restored, await encodeSaveString(game))
  const after = getBuildingAt(restored, 8, 8)
  if (after?.type !== 'smelter') throw new Error('未恢复电热腔')
  stepChamber(restored, 8, 8, after, dt)
  expect(after.progress).toBeCloseTo(progress, 3)
  expect(after.thermal?.limit).toBe('cold')
  after.chamberTemp = 750
  for (let i = 0; i < 75; i++) stepChamber(restored, 8, 8, after, dt)
  expect(after.activeRuleId).toBeNull()
  expect(after.outputQueue.map((x) => x.type)).toEqual(['iron_ingot'])
  expect(after.gasOutBuf.steam).toBeCloseTo(430, 1)
})

test('两种反应容器在失压时都保留进度和产物，恢复后续做', () => {
  const game = world()
  const b = createBuilding('smelter', 0)
  b.chamberTemp = 310
  b.targetTempC = 0
  b.gasesIn = { co: 300, h2: 600, o2: 3800 }
  setBuildingAt(game, 8, 8, b)
  stepChamber(game, 8, 8, b, dt)
  expect(b.activeRuleId).toBe('methanol_synthesis')
  const p = b.progress
  const v = b.liqOutBuf.ch3oh
  b.gasesIn = {}
  stepChamber(game, 8, 8, b, dt)
  expect(b.thermal?.limit).toBe('pressure')
  expect(b.progress).toBe(p)
  expect(b.liqOutBuf.ch3oh).toBe(v)
  b.gasesIn = { o2: 4600 }
  stepChamber(game, 8, 8, b, dt)
  expect(b.progress).toBeGreaterThan(p)
  const t = createBuilding('hp_tank', 0)
  t.fluids = { co: 300, h2: 600 }
  t.temp = 300
  t.pressure = 6
  stepTankReaction(t, 0.3, 1, true)
  t.pressure = 1
  stepTankReaction(t, 2, 1, true)
  expect(t.progress).toBeCloseTo(0.2)
  expect(t.thermal?.limit).toBe('pressure')
  expect(t.fluids.ch3oh).toBeCloseTo(0.28)
  t.pressure = 7
  stepTankReaction(t, 2, 1, true)
  expect(t.activeRuleId).toBeNull()
  expect(t.fluids.ch3oh).toBeCloseTo(1.4)
})

test('导热管有独立的流入与流出，断开后设备不保留旧读数', () => {
  const game = world()
  const hot = furnace(game, 7, 'co', 800)
  const cold = furnace(game, 9, 'h2', 655)
  const pipe = createBuilding('heat_pipe', 0)
  pipe.temp = 730
  setBuildingAt(game, 8, 8, pipe)
  solveConduction(game, [{ x: 8, y: 8, b: pipe }], dt)
  expect(pipe.thermal).toMatchObject({ from: 3, to: 1 })
  expect(hot.thermal?.outgoing).toBeGreaterThan(0)
  expect(cold.thermal?.incoming).toBeGreaterThan(0)
  setBuildingAt(game, 8, 8, null)
  stepSimulation(game, dt)
  expect(cold.thermal?.incoming).toBe(0)
  expect(hot.thermal?.outgoing).toBe(0)
})

test('双炉联动能让处在维持温度边缘的吸热批次完成', () => {
  function run(linked: boolean, hotT: number, stopped = false) {
    const game = world()
    const hot = furnace(game, 7, 'co', hotT)
    if (stopped) hot.solidOutMask = 0
    const cold = furnace(game, 9, 'h2', 655)
    const pipe = createBuilding('heat_pipe', 0)
    pipe.temp = 655
    if (linked) setBuildingAt(game, 8, 8, pipe)
    let slow = false
    for (let i = 0; i < 120; i++) {
      stepSimulation(game, dt)
      slow ||= cold.thermal?.limit === 'slow'
    }
    return {
      hot: hot.outputQueue.length,
      cold: cold.outputQueue.length,
      slow,
      progress: cold.progress,
    }
  }
  const off = run(false, 750)
  const on = run(true, 750)
  // Identical hot charge and initial temperatures, with its solid outlet
  // closed to isolate passive preheating from heat released by the reaction.
  const passive = run(true, 750, true)
  expect(off.slow).toBe(true)
  expect(off.cold).toBe(0)
  expect(passive.hot).toBe(0)
  expect(passive.cold).toBe(0)
  expect(passive.progress).toBeGreaterThan(off.progress)
  expect(on.cold).toBe(1)
  expect(on.hot).toBe(1)
})

test('原料齐备但温度不足时提示升温，达到条件再扣料', () => {
  const game = world()
  const b = furnace(game, 8, 'h2', 450)
  stepChamber(game, 8, 8, b, dt)
  expect(b.thermal).toMatchObject({ limit: 'cold', threshold: 650, candidate: 'iron_h2_reduction' })
  expect(b.solids).toHaveLength(1)
  expect((b.gasesIn.h2 ?? 0) + (b.gasOutBuf.h2 ?? 0)).toBeCloseTo(430, 8)
  b.chamberTemp = 655
  stepChamber(game, 8, 8, b, dt)
  expect(b.thermal).toMatchObject({ limit: 'slow', threshold: 657 })
  const partial = b.progress
  b.chamberTemp = 750
  stepChamber(game, 8, 8, b, dt)
  expect(b.progress - partial).toBeGreaterThan(partial)
  expect(b.thermal?.limit).toBeNull()
  expect(b.solids).toHaveLength(0)
  expect(b.activeRuleId).toBe('iron_h2_reduction')
})

test('储罐出口没有余量时，进度、产物和放热同步停止', () => {
  const tank = createBuilding('tank', 0)
  tank.temp = 300
  tank.pressure = 6
  tank.fluids = { co: 300, h2: 600, ch3oh: 2000 }
  stepTankReaction(tank, 0.5, 1, true)
  expect(tank.thermal?.limit).toBe('output')
  expect(tank.progress).toBe(0)
  expect(tank.temp).toBe(300)
  expect(tank.fluids.ch3oh).toBe(2000)
  tank.fluids.ch3oh = 1999.3
  stepTankReaction(tank, 2, 1, true)
  expect(tank.progress).toBeCloseTo(0.5)
  expect(tank.fluids.ch3oh).toBeCloseTo(2000)
  expect(tank.temp).toBeGreaterThan(300)
})
