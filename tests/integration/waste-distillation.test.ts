import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { createGame } from '@/core/state'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import demo from '../../docs/examples/waste-distillation.txt?raw'
import type { GameState } from '@/core/types/game'
import { stepSimulation } from '@/simulation/step'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { checkpoint, experiment } from './experiment'
import { getLiquidTotal } from '@/simulation/fluid/properties'
import { HEAT_TO_KW } from '@/data/balance'
import { liquidRules } from '@/data/phase'

// Local heat path and two top ports only. The vapour receiver cools
// against ambient air. It has no connection to the generator's exhaust.
test('煤电余热驱动甲醇水溶液蒸馏，回收冷凝液，断热后停产，恢复传热后复产', async () => {
  const { g, x, y } = experiment(5, 3)
  const hot = createBuilding('tank', 0)
  hot.fluids = { water: 20, ch3oh: 20 }
  hot.topPortMask = 2
  const cold = createBuilding('tank', 0)
  cold.topPortMask = 8
  const cooler = () => Object.assign(createBuilding('heat_exchanger', 1), { fluidClosedMask: 15 })
  setBuildingAt(g, x, y + 1, createBuilding('coal_gen', 1))
  setBuildingAt(g, x + 1, y + 1, createBuilding('heat_pipe', 1))
  setBuildingAt(g, x + 2, y + 1, hot)
  setBuildingAt(g, x + 3, y + 1, cold)
  setBuildingAt(g, x + 4, y + 1, cooler())
  setBuildingAt(g, x + 3, y, cooler())
  function measure(world: GameState, seconds: number, connected = true) {
    const boiler = getBuildingAt(world, x + 2, y + 1),
      receiver = getBuildingAt(world, x + 3, y + 1)
    const gen = getBuildingAt(world, x, y + 1),
      pipe = getBuildingAt(world, x + 1, y + 1)
    if (
      boiler?.type !== 'tank' ||
      receiver?.type !== 'tank' ||
      pipe?.type !== 'heat_pipe' ||
      gen?.type !== 'coal_gen'
    )
      throw new Error('蒸馏设备丢失')
    pipe.closedMask = connected ? 0 : 15
    let heat = 0
    const start = getLiquidTotal(receiver.fluids)
    for (let tick = 0; tick < seconds * 30; tick++) {
      if (!gen.fuelQueue.length) gen.fuelQueue.push('coal')
      stepSimulation(world, 1 / 30)
      heat +=
        ((boiler.thermal?.incoming ?? 0) * (boiler.thermal?.capacity ?? 0) * HEAT_TO_KW) / (seconds * 30)
    }
    const liquid = getLiquidTotal(receiver.fluids)
    const fraction = (receiver.fluids.ch3oh ?? 0) / Math.max(0.00001, liquid)
    for (const key of ['water', 'ch3oh']) {
      const phase = liquidRules.get(key)!
      const total = [boiler, receiver].reduce(
        (n, b) => n + (b.fluids[key] ?? 0) + (b.fluids[phase.gas] ?? 0) / phase.slPerL,
        0,
      )
      expect(total).toBeCloseTo(20, 3)
    }
    return {
      temp: boiler.temp,
      cold: receiver.temp,
      heat,
      liquid,
      fraction,
      rate: (liquid - start) / seconds,
    }
  }
  const startup = measure(g, 45)
  const states = await checkpoint(g)
  const production = measure(g, 10)
  const copies = states.map((world) => measure(world, 10))
  const residual = measure(g, 8, false)
  const stopped = measure(g, 8, false)
  const resumed = measure(g, 30)
  const control = measure(states[0], 16)
  expect(startup.temp).toBeGreaterThan(startup.cold)
  expect(production.heat).toBeGreaterThan(0)
  expect(production.rate).toBeGreaterThan(0.05)
  expect(production.fraction).toBeGreaterThan(0.65)
  expect(production.fraction).toBeLessThan(1)
  for (const copy of copies) {
    expect(copy.liquid).toBeCloseTo(production.liquid, 3)
    expect(copy.temp).toBeCloseTo(production.temp, 1)
    expect(copy.fraction).toBeCloseTo(production.fraction, 4)
    expect(copy.rate).toBeCloseTo(production.rate, 4)
  }
  expect(residual.heat).toBe(0)
  expect(residual.rate).toBeLessThan(production.rate)
  expect(stopped.heat).toBe(0)
  expect(stopped.rate).toBeCloseTo(0, 4)
  expect(control.rate).toBeGreaterThan(0.05)
  expect(control.temp).toBeGreaterThan(stopped.temp)
  expect(resumed.heat).toBeGreaterThan(0)
  expect(resumed.rate).toBeGreaterThan(0.05)
  expect(resumed.fraction).toBeGreaterThan(0.6)
}, 120000)

// The example uses the actual mine, conveyor and generator. Its 15 belt cells,
// hopper and partly burned coal cannot supply 100 seconds without fresh mining.
test('玩家示例存档靠煤矿与传送带自动补燃料，存量煤用尽后仍能蒸馏', async () => {
  const game = createGame()
  await decodeAndApplySaveString(game, demo)
  recomputePowerGrid(game)
  const mine = getBuildingAt(game, 30, 22)
  const generator = getBuildingAt(game, 21, 21)
  const receiver = getBuildingAt(game, 24, 21)
  if (mine?.type !== 'miner' || generator?.type !== 'coal_gen' || receiver?.type !== 'tank')
    throw new Error('示例存档缺少供煤或蒸馏设备')
  const initial = getLiquidTotal(receiver.fluids)
  expect(initial).toBeGreaterThan(0)
  let previous = initial
  for (let period = 0; period < 5; period++) {
    for (let step = 0; step < 600; step++) stepSimulation(game, 1 / 30)
    expect(mine.powered).toBe(true)
    expect(generator.energy?.generationKW).toBeGreaterThan(0)
    const collected = getLiquidTotal(receiver.fluids)
    expect(collected).toBeGreaterThan(previous + 0.5)
    expect((receiver.fluids.ch3oh ?? 0) / collected).toBeGreaterThan(0.6)
    previous = collected
  }
}, 120000)
