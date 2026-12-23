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
// against ambient air. It has no connection to the firebox exhaust.
test('火炉供热驱动甲醇水溶液蒸馏，回收冷凝液，断热后停产，恢复传热后复产', async () => {
  const { g, x, y } = experiment(5, 3)
  const hot = createBuilding('tank', 0)
  hot.fluids = { water: 20, ch3oh: 20 }
  hot.topPortMask = 2
  const cold = createBuilding('tank', 0)
  cold.topPortMask = 8
  const cooler = () => Object.assign(createBuilding('heat_exchanger', 1), { fluidClosedMask: 15 })
  setBuildingAt(g, x, y + 1, createBuilding('furnace', 1))
  setBuildingAt(g, x + 1, y + 1, createBuilding('heat_pipe', 1))
  setBuildingAt(g, x + 2, y + 1, hot)
  setBuildingAt(g, x + 3, y + 1, cold)
  setBuildingAt(g, x + 4, y + 1, cooler())
  setBuildingAt(g, x + 3, y, cooler())
  function measure(world: GameState, seconds: number, connected = true) {
    const boiler = getBuildingAt(world, x + 2, y + 1),
      receiver = getBuildingAt(world, x + 3, y + 1)
    const furnace = getBuildingAt(world, x, y + 1),
      pipe = getBuildingAt(world, x + 1, y + 1)
    if (
      boiler?.type !== 'tank' ||
      receiver?.type !== 'tank' ||
      pipe?.type !== 'heat_pipe' ||
      furnace?.type !== 'furnace'
    )
      throw new Error('蒸馏设备丢失')
    // Regulate contact with the hot furnace to avoid boiling the receiver dry.
    let heat = 0
    const start = getLiquidTotal(receiver.fluids)
    for (let tick = 0; tick < seconds * 30; tick++) {
      pipe.closedMask = connected && boiler.temp < 93 ? 0 : 15
      if (!furnace.fuelBuf.length) furnace.fuelBuf.push({ type: 'coal', temp: 25 })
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
  const residual = measure(g, 32, false)
  const stopped = measure(g, 8, false)
  const resumed = measure(g, 30)
  const control = measure(states[0], 40)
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

test('旧厂在原址保留占位方块，其后记录和库存正确解码，方块无产能', async () => {
  const game = createGame()
  await decodeAndApplySaveString(game, demo)
  for (const world of [game, ...(await checkpoint(game))]) {
    recomputePowerGrid(world)
    const marker = getBuildingAt(world, 21, 21)
    expect(marker?.type).toBe('placeholder')
    expect(getBuildingAt(world, 30, 22)?.type).toBe('miner')
    const receiver = getBuildingAt(world, 24, 21)
    expect(receiver?.type === 'tank' && getLiquidTotal(receiver.fluids)).toBeGreaterThan(0)
    stepSimulation(world, 1 / 30)
    expect(marker?.energy).toBeUndefined()
    expect(world.world.powerState.networks.flatMap((n) => n.nodes).some((n) => n.b === marker)).toBe(false)
  }
})
