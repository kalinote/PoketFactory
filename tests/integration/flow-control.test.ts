import { expect, test } from 'vitest'
import { createBuilding, createLegacyBuilding } from '@/buildings/factory'
import { setPortFilterList } from '@/buildings/ports'
import { getBuildingPowerDemand } from '@/buildings/kinds'
import { createGame } from '@/core/state'
import { getBuildingAt, makeEmptyGrid, setBuildingAt } from '@/world/grid'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { solveConduction } from '@/simulation/thermal/conduction'
import { sampleControls } from '@/simulation/fluid/control'
import { stepRegulator } from '@/simulation/electricity/regulator'
import { stepTrap } from '@/simulation/fluid/trap'
import { transferFluids } from '@/simulation/fluid/flow'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { loadGame, saveGame } from '@/persistence/local'
import { encodeSaveString } from '@/persistence/codec/encode'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'

function world() {
  let text = ''
  const g = createGame({
    storage: {
      setItem: (_, v) => {
        text = v
      },
      getItem: () => text,
    },
  })
  g.world.mapSeed = 'SIM-3'
  g.world.grid = makeEmptyGrid()
  initEnvTempGrid(g)
  return g
}

function exchanger() {
  const game = world()
  const hx = createBuilding('heat_exchanger', 0)
  hx.isolated = true
  const hot = Object.assign(createBuilding('hp_pipe', 2), { temp: 120, pressure: 7, fluids: { o2: 600 } })
  const cooled = createBuilding('hp_pipe', 2)
  const cold = Object.assign(createLegacyBuilding('tank', 1), {
    temp: 10,
    pressure: 2,
    liqHead: 2,
    fluids: { water: 1200, ch3oh: 300 },
  })
  setPortFilterList(cold, 1, ['water'])
  const heated = createBuilding('pipe', 1)
  setBuildingAt(game, 5, 5, hx)
  setBuildingAt(game, 5, 4, hot)
  setBuildingAt(game, 5, 6, cooled)
  setBuildingAt(game, 4, 5, cold)
  setBuildingAt(game, 6, 5, heated)
  const step = () => solveConduction(game, [{ x: 5, y: 5, b: hx }], 0.1)
  return { game, hx, hot, cooled, cold, heated, step }
}

test('南北高压气和东西低压水隔壁换热，遵守过滤，双向无串料', () => {
  const { game, hx, hot, cooled, cold, heated, step } = exchanger()
  expect(pushFluidToTarget(game, 5, 5, 1, { water: 1 }, 1, 25, 'low')).toBe(0)
  step()
  expect(Object.keys(cooled.fluids)).toEqual(['o2'])
  expect(Object.keys(heated.fluids)).toEqual(['water'])
  expect(cold.fluids.ch3oh).toBe(300)
  expect(hot.fluids.o2 + (cooled.fluids.o2 ?? 0)).toBeCloseTo(600)
  expect(cold.fluids.water + (heated.fluids.water ?? 0)).toBeCloseTo(1200)
  expect(cooled.temp).toBeLessThan(hot.temp)
  expect(heated.temp).toBeGreaterThan(cold.temp)
  expect(cooled.temp).toBeGreaterThanOrEqual(heated.temp)
  expect(hx.lastTransferKW).toBeGreaterThan(0)
  expect(hx.fluids).toEqual({})
  expect(hx.channels?.[0]?.dir).toBe(2)
  expect(hx.channels?.[1]?.dir).toBe(1)
  cooled.pressure = 9
  step()
  expect(hx.channels?.[0]?.dir).toBe(0)
})

test.each(['closed', 'blocked', 'tier'])('一路断流时另一路不受热且仍能通流 · %s', (why) => {
  const { game, hx, hot, cooled, heated, step } = exchanger()
  if (why === 'closed') hx.fluidClosedMask = 1
  if (why === 'blocked') cooled.frozen = { water: 100 }
  if (why === 'tier') setBuildingAt(game, 5, 6, createBuilding('pipe', 2))
  step()
  expect(hot.fluids.o2).toBe(600)
  expect(hx.lastTransferKW).toBe(0)
  expect(heated.fluids.water).toBeGreaterThan(0)
  expect(heated.temp).toBeCloseTo(10)
})

test('双流路的低压侧遵守阀门方向、开关和开度', () => {
  const { game, hx, cold, step } = exchanger()
  const valve = Object.assign(createBuilding('valve', 3), { open: true, flowRate: 0.25 })
  setBuildingAt(game, 6, 5, valve)
  step()
  expect(hx.channels?.[1]).toBeNull()
  valve.dir = 1
  valve.open = false
  step()
  expect(cold.fluids.water).toBe(1200)
  valve.open = true
  step()
  expect(hx.channels?.[1]?.flow).toBeCloseTo(3)
  expect(valve.fluids.water).toBeCloseTo(0.3)
})

test('普通阀仅限流，节流按介质温变，做功膨胀降温并仅在实际出流时发电', () => {
  const game = world()
  const valve = Object.assign(createBuilding('valve', 1), {
    temp: 25,
    pressure: 4,
    flowRate: 0.25,
    fluids: { o2: 500 },
  })
  const out = createBuilding('pipe', 1)
  setBuildingAt(game, 3, 2, valve)
  setBuildingAt(game, 4, 2, out)
  transferFluids(game, 0.1)
  expect(out.temp).toBe(25)
  expect(out.fluids.o2).toBeCloseTo(56.25)
  const high = createBuilding('hp_pipe', 1)
  high.temp = 25
  high.pressure = 4
  const reg = createLegacyBuilding('regulator', 1)
  setBuildingAt(game, 2, 2, high)
  setBuildingAt(game, 3, 2, reg)
  function run(throttle: boolean, gas: string) {
    high.fluids = { [gas]: 500 }
    reg.throttle = throttle
    out.fluids = {}
    out.pressure = 1
    stepRegulator(game, 3, 2, reg, 0.1)
    return out.temp
  }
  const expanded = run(false, 'o2')
  expect(reg.genKW).toBeGreaterThan(0)
  const throttled = run(true, 'o2')
  expect(throttled).toBeGreaterThan(expanded)
  expect(throttled).toBeLessThan(25)
  expect(reg.genKW).toBe(0)
  expect(run(true, 'h2')).toBeGreaterThan(25)
  high.temp = -70
  expect(run(true, 'o2')).toBeLessThan(-70)
  expect(run(false, 'o2')).toBeLessThanOrEqual(-70)
  out.pressure = 5
  reg.throttle = false
  stepRegulator(game, 3, 2, reg, 0.1)
  expect(reg.genKW).toBe(0)
  expect(reg.stream).toBeUndefined()
})

test('压力旁通阀在回差内保持状态，断线停止；低液位补水和高液位排水方向相反', () => {
  const game = world()
  const tank = createBuilding('tank', 1)
  const valve = createBuilding('valve', 1)
  const trap = createBuilding('steam_trap', 1)
  const pump = createBuilding('pump', 1)
  const out = createBuilding('pipe', 1)
  setBuildingAt(game, 1, 2, tank)
  setBuildingAt(game, 2, 2, trap)
  setBuildingAt(game, 3, 2, out)
  setBuildingAt(game, 5, 2, valve)
  setBuildingAt(game, 6, 2, pump)
  valve.control = { x: 1, y: 2, signal: 'pressure', low: 2, high: 5, above: true, running: false }
  trap.control = { x: 1, y: 2, signal: 'level', low: 20, high: 80, above: true, running: false }
  pump.control = { ...trap.control, above: false }
  tank.pressure = 3
  tank.fluids = { water: 400, o2: 4000 }
  sampleControls(game)
  expect(valve.open).toBe(false)
  expect(getBuildingPowerDemand(pump)).toBeGreaterThan(0)
  stepTrap(game, 2, 2, trap, 0.1)
  expect(out.fluids).toEqual({})
  tank.fluids.water = 1600
  tank.pressure = 5
  expect(sampleControls(game)).toBe(true)
  expect(valve.open).toBe(true)
  expect(getBuildingPowerDemand(pump)).toBe(0)
  stepTrap(game, 2, 2, trap, 0.1)
  expect(out.fluids.water).toBeGreaterThan(0)
  expect(tank.fluids.o2).toBe(4000)
  tank.pressure = 3
  sampleControls(game)
  expect(valve.open).toBe(true)
  setBuildingAt(game, 1, 2, null)
  sampleControls(game)
  expect(valve.open).toBe(false)
  expect(trap.control.running).toBe(false)
  expect(pump.control.running).toBe(false)
  expect(valve.signalValue).toBeNull()
})

test('JSON、PF 读档恢复换热和节流模式，回差带内保留上一次启停状态', async () => {
  const game = world()
  const ctrl = {
    x: 5,
    y: 4,
    low: -8.5,
    high: 1.2,
    above: true,
    running: true,
    signal: 'temperature' as const,
  }
  const sensor = createBuilding('caster', 1)
  sensor.temp = 0
  setBuildingAt(game, 5, 4, sensor)
  setBuildingAt(game, 4, 4, Object.assign(createBuilding('compressor', 1), { control: ctrl }))
  setBuildingAt(game, 3, 2, Object.assign(createBuilding('regulator', 1), { throttle: true }))
  setBuildingAt(
    game,
    2,
    2,
    Object.assign(createBuilding('heat_exchanger', 0), { isolated: true, fluidClosedMask: 2 }),
  )
  function verify() {
    sampleControls(game)
    expect(getBuildingAt(game, 4, 4)).toMatchObject({ control: ctrl, signalValue: 0 })
    expect(getBuildingAt(game, 3, 2)).toMatchObject({ throttle: true })
    expect(getBuildingAt(game, 2, 2)).toMatchObject({ isolated: true, fluidClosedMask: 2 })
  }
  expect(saveGame(game)).toBe(true)
  expect(loadGame(game)).toBe(true)
  verify()
  await decodeAndApplySaveString(game, await encodeSaveString(game))
  verify()
})
