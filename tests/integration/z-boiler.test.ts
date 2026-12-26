import { drySite } from '../../scripts/metric-sites'
import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { MIX_STEP } from '@/data/atmosphere'
import { createGame } from '@/core/state'
import type { GameState } from '@/core/types/game'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { readAir } from '@/simulation/environment/air'
import { stepSimulation } from '@/simulation/step'
import { boilAt, waterRule } from './z-helpers'
import { surface } from '@/simulation/space/liquid'
import { buildingAt, panelAt, liquidAt } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { measureLab, at, build, bottom, boilerLab, inlet, outlet, relief, run, sumWater } from './z-helpers'
import { checkpoint } from './experiment'

async function sample(name: string) {
  const g = createGame({ random: () => 0.5 })
  const pf = readFileSync('docs/examples/z-' + name + '.txt', 'utf8').trim()
  await decodeAndApplySaveString(g, pf)
  return g
}
const column = [at(), at(0, 0, 1), at(0, 0, 2)]
const top = (g: GameState) => readAir(g, outlet.cell)
const stock = (g: GameState) =>
  sumWater(g, column) +
  column.reduce((sum, id) => {
    const air = readAir(g, id)
    return sum + (air.amountSL * (air.fractions.steam ?? 0)) / waterRule.slPerL
  }, 0)
function machines(g: GameState) {
  const turbine = buildingAt(g.world, at(1, 0, 2))
  const load = buildingAt(g.world, at(1, 1, 2))
  const vent = buildingAt(g.world, at(2, 0, 2))
  const heater = buildingAt(g.world, at(0, 0, -1))
  const pump = buildingAt(g.world, at(-2))
  if (
    turbine?.type !== 'turbine' ||
    load?.type !== 'intake' ||
    vent?.type !== 'vent' ||
    heater?.type !== 'smelter' ||
    pump?.type !== 'pump'
  )
    throw Error('实验设备缺失')
  return { turbine, load, vent, heater, pump }
}

test('Z-7 水池、储罐 PF 示例在完整模拟中恢复，切到任意观察层都保持水量', async () => {
  const pond = await sample('pool'),
    tank = await sample('tank')
  run(atLevel(pond, 5), 4)
  run(atLevel(tank, -6), 4)
  expect(sumWater(pond)).toBeCloseTo(7500, 4)
  expect(surface(pond, at(0, 0, -2)).depth).toBeCloseTo(1.5, 2)
  expect(sumWater(tank)).toBeCloseTo(18000, 4)
  expect(readAir(tank, at(1, 1, 3)).pressure).toBeCloseTo(2.0265, 2)
})

test('C1、C2 从冷态 PF 到独立电网带载，跨步长、气液存量和真实尾汽', { timeout: 240000 }, async () => {
  const g = await sample('boiler')
  const s = g.world.space,
    { heater } = machines(g)
  const base = stock(g),
    initial = s.ledger.pipeIn
  expect(base).toBeCloseTo(12)
  run(g, 10)
  const copper = panelAt(s, bottom.cell, bottom.dir)!
  measureLab('C1', {
    time: s.elapsed,
    heater: heater.chamberTemp,
    plate: copper.temp,
    water: s.liquids.get(at())!.layers[0]!.temp,
    pressure: top(g).pressure,
    generated: s.ledger.vaporized,
  })
  expect(heater.chamberTemp).toBeGreaterThan(copper.temp)
  expect(copper.temp).toBeGreaterThan(s.liquids.get(at())!.layers[0]!.temp)
  expect(copper.heat).toBeGreaterThan(0)
  expect(s.ledger.heatIn).toBeGreaterThan(0)
  run(g, 67)
  measureLab('C1', {
    time: s.elapsed,
    heater: heater.chamberTemp,
    plate: copper.temp,
    water: s.liquids.get(at())?.layers[0]?.temp,
    pressure: top(g).pressure,
    steam: top(g).fractions.steam,
    generated: s.ledger.vaporized,
    latent: s.ledger.latent,
    otherGas: s.ledger.gasOut - s.ledger.steamOut,
  })
  expect(s.ledger.latent).toBeGreaterThan(0)
  expect(top(g).fractions.steam).toBeGreaterThan(0.98)
  expect(s.ledger.gasOut - s.ledger.steamOut).toBeGreaterThan(2800)
  expect(stock(g) + s.ledger.steamOut / waterRule.slPerL).toBeCloseTo(base + s.ledger.pipeIn - initial, 4)
  const [json, pf] = await checkpoint(g)
  function measure(game: GameState, rate: number) {
    const { turbine, load, vent, pump } = machines(game)
    const ledger = game.world.space.ledger
    const pre = ledger.steamOut
    const before = ledger.gasOut
    let available = Infinity,
      minDelivery = Infinity,
      minUse = Infinity,
      minTail = Infinity
    const initialBuffer = Object.values(turbine.inFluids ?? {}).reduce((a, b) => a + b, 0)
    let generation = 0,
      used = 0,
      pumpPower = 0,
      heatPower = 0
    const hot = machines(game).heater
    let exhaust = 0,
      feed = 0
    for (let i = 0; i < 30 * rate; i++) {
      const previous = ledger.steamOut
      stepSimulation(game, 1 / rate)
      generation += turbine.genKW / (rate * 30)
      used += (10 * load.powerRatio) / (rate * 30)
      pumpPower += (15 * pump.powerRatio) / (rate * 30)
      heatPower += (20 * hot.powerRatio) / (rate * 30)
      exhaust += vent.dischargedSL ?? 0
      minDelivery = Math.min(minDelivery, (ledger.steamOut - previous) * rate)
      minTail = Math.min(minTail, (vent.dischargedSL ?? 0) * rate)
      available = Math.min(available, turbine.genKW)
      minUse = Math.min(minUse, load.powerRatio, load.actualRpm / 1200)
      feed += (pump.lastWaterLS ?? 0) / rate
    }
    expect(available).toBeGreaterThan(0)
    expect(minUse).toBeGreaterThan(0.9)
    expect(minDelivery).toBeGreaterThan(100)
    expect(minTail).toBeGreaterThan(100)
    expect(feed).toBeGreaterThan(10)
    expect(atLevel(game, 2).world.powerState.networks[0]?.supply).toBe(turbine.genKW)
    expect(atLevel(game, 2).world.powerState.totalDemand).toBe(10)
    expect(atLevel(game, 0).world.powerState.totalDemand).toBe(15)
    expect(atLevel(game, -1).world.powerState.totalDemand).toBe(20)
    const buffer = Object.values(turbine.inFluids ?? {}).reduce((a, b) => a + b, 0)
    expect(exhaust + buffer - initialBuffer).toBeCloseTo(ledger.gasOut - before, 3)
    expect(stock(game) + ledger.steamOut / waterRule.slPerL).toBeCloseTo(base + ledger.pipeIn - initial, 3)
    const net = used - pumpPower - heatPower
    expect(used).toBeGreaterThan(9)
    expect(pumpPower).toBeCloseTo(15)
    expect(heatPower).toBeCloseTo(20)
    measureLab('C2', {
      rate,
      feed,
      steam: ledger.steamOut - pre,
      exhaust,
      minDelivery,
      minTail,
      available,
      generation,
      used,
      pumpPower,
      heatPower,
      net,
    })
    return ledger.steamOut - pre
  }
  const normal = measure(json, 30),
    half = measure(pf, 60)
  expect(Math.abs(normal / half - 1)).toBeLessThan(0.05)
})

test('C3、C4 断热冷凝，重启、堵塞存档、双格式泄压', { timeout: 240000 }, async () => {
  const g = await sample('running'),
    s = g.world.space
  run(g, 1)
  const { turbine } = machines(g)
  const running = turbine.genKW
  const before = s.ledger.condensed
  build(g, [{ ...bottom, opening: 0 }])
  run(g, 34)
  expect(running).toBeGreaterThan(0)
  expect(turbine.genKW).toBe(0)
  measureLab('C3', { coldKW: turbine.genKW, condensed: s.ledger.condensed - before, abs: top(g).pressure })
  expect(s.ledger.condensed).toBeGreaterThan(before)
  expect(top(g).pressure).toBeLessThan(1.1)
  build(g, [bottom])
  run(g, 53)
  expect(turbine.genKW).toBeGreaterThan(0)
  const p = top(g).pressure,
    delivered = s.ledger.steamOut
  build(g, [{ ...outlet, opening: 0 }])
  run(g, 12)
  const high = top(g).pressure
  measureLab('C4', { p, high, before: boilAt(p), after: boilAt(high), blocked: turbine.genKW })
  expect(high).toBeGreaterThan(p + 0.2)
  expect(boilAt(high)).toBeGreaterThan(boilAt(p))
  expect(turbine.genKW).toBe(0)
  expect(s.ledger.steamOut).toEqual(delivered)
  for (const restored of await checkpoint(g)) {
    expect(top(restored).pressure).toBeCloseTo(high, 5)
    expect(panelAt(restored.world.space, outlet.cell, outlet.dir)?.opening).toEqual(0)
    build(restored, [outlet, relief])
    run(restored, 6)
    expect(top(restored).pressure).toBeLessThan(high)
    expect(restored.world.space.ledger.steamOut).toBeGreaterThan(delivered)
    expect(machines(restored).turbine.genKW).toBeGreaterThan(0)
  }
})

test('C5 空烧无新增水蒸气，断供耗尽不再持续带载', { timeout: 180000 }, async () => {
  const dry = boilerLab(0, false, 0)
  run(dry, 25)
  expect(dry.world.space.ledger.vaporized).toBe(0)
  expect(dry.world.space.ledger.steamOut).toBe(0)
  const g = await sample('running')
  expect(machines(g).turbine.genKW).toBeGreaterThan(0)
  const ledger = g.world.space.ledger
  const admitted = ledger.pipeIn
  const before = stock(g) + ledger.steamOut / waterRule.slPerL
  build(g, [{ ...inlet, opening: 0 }])
  expect(g.world.space.ledger.vaporized).toBeGreaterThan(0)
  expect(panelAt(g.world.space, inlet.cell, inlet.dir)?.opening).toBe(0)
  run(g, 95)
  measureLab('C5', { water: liquidAt(g.world.space, at()), gen: machines(g).turbine.genKW })
  expect(liquidAt(g.world.space, at())).toBeLessThan(0.001)
  expect(machines(g).turbine.genKW).toBe(0)
  expect(ledger.pipeIn).toEqual(admitted)
  expect(stock(g) + ledger.steamOut / waterRule.slPerL).toBeCloseTo(before, 4)
})

test('Z-7 已带载快照从原压力和余热继续，每秒有实际蒸汽交付', async () => {
  const g = await sample('running')
  const baseline = g.world.space.ledger.steamOut
  expect(g.world.space.elapsed).toBeCloseTo(77)
  expect(top(g).fractions.steam).toBeGreaterThan(0.98)
  run(g, 1)
  expect(g.world.space.ledger.steamOut - baseline).toBeGreaterThan(100)
  expect(machines(g).turbine.genKW).toBeGreaterThan(0)
  expect(machines(g).load.powerRatio).toBeGreaterThan(0.9)
})

test('C4 独立泄压阀按实际混合物泄放，同步检查罐内水当量，未向轮机记功', { timeout: 60000 }, async () => {
  const g = await sample('running')
  build(g, [{ ...outlet, opening: 0 }])
  run(g, 12)
  const s = g.world.space
  const pressure = top(g).pressure
  const before = stock(g)
  const water = s.ledger.pipeIn
  const delivered = s.ledger.steamOut
  build(g, [{ ...relief, opening: 1 }])
  let released = 0
  const valve = panelAt(s, relief.cell, relief.dir)!
  for (let i = 0; i < 6 * 30; i++) {
    const prior = g.world.atmosphere.clock
    stepSimulation(g, 1 / 30)
    if (g.world.atmosphere.clock !== prior) released += (valve.steamRate ?? 0) * MIX_STEP
  }
  expect(valve.medium).toBe('gas')
  expect(top(g).pressure).toBeLessThan(pressure)
  measureLab('C4-valve', { released, pressure, after: top(g).pressure })
  expect(released).toBeGreaterThan(100)
  expect(s.ledger.steamOut).toBe(delivered)
  expect(machines(g).turbine.genKW).toBe(0)
  expect(stock(g) + released / waterRule.slPerL).toBeCloseTo(before + s.ledger.pipeIn - water, 5)
})

test('A11 米制冷启动锅炉 · 真实排汽、独立负载连续 60 秒与断热停机', { timeout: 240000 }, () => {
  const g = boilerLab(12, true, 650, drySite()),
    s = g.world.space
  const { turbine, heater, load, vent } = machines(g)
  const base = stock(g),
    initial = s.ledger.pipeIn
  expect(base).toBeCloseTo(12, 5)
  run(g, 10)
  const copper = panelAt(s, bottom.cell, bottom.dir)!
  const liquid = s.liquids.get(at())!.layers[0]!
  expect(heater.chamberTemp).toBeGreaterThan(copper.temp)
  expect(copper.temp).toBeGreaterThan(liquid.temp)
  expect(copper.heat).toBeGreaterThan(0)
  measureLab('UNIT-A11-cold', { heater: heater.chamberTemp, copper: copper.temp, liquid: liquid.temp })
  // Extra headspace holds more air than the historic 1,000 L test bay.
  run(g, 100)
  const start = s.ledger.gasOut
  const buffer = () => Object.values(turbine.inFluids ?? {}).reduce((a, b) => a + b, 0)
  const first = buffer()
  let used = 0,
    exhaust = 0,
    generated = 0
  for (let i = 0; i < 1800; i++) {
    stepSimulation(g, 1 / 30)
    used += (10 * load.powerRatio) / 1800
    generated += turbine.genKW / 1800
    exhaust += vent.dischargedSL ?? 0
  }
  measureLab('UNIT-A11-hot', {
    generated,
    used,
    exhaust,
    steam: top(g).fractions.steam,
    feed: s.ledger.pipeIn - initial,
    liquid: sumWater(g, column),
    pressure: top(g).pressure,
  })
  expect(top(g).fractions.steam).toBeGreaterThan(0.98)
  expect(used).toBeGreaterThanOrEqual(9)
  expect(exhaust).toBeGreaterThan(0)
  expect(exhaust + buffer() - first).toBeCloseTo(s.ledger.gasOut - start, 3)
  const balance = () =>
    expect(stock(g) + s.ledger.steamOut / waterRule.slPerL).toBeCloseTo(base + s.ledger.pipeIn - initial, 3)
  balance()
  build(g, [{ ...bottom, opening: 0 }])
  const before = s.ledger.condensed
  run(g, 75)
  expect(turbine.genKW).toBe(0)
  expect(s.ledger.condensed).toBeGreaterThan(before)
  balance()
})
