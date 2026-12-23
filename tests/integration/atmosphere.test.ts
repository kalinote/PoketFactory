import { ventilatedRoom } from '../support/ventilated-room'
import { stepTurbine } from '@/simulation/electricity/turbine'
import { test, expect } from 'vitest'
import { createGame } from '@/core/state'
import { createBuilding } from '@/buildings/factory'
import { setupStarterFactory } from '@/world/starter'
import { makeEmptyGrid, setBuildingAt, getBuildingAt } from '@/world/grid'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { atmospherePreset, createAtmosphere, UPPER_AIR } from '@/data/atmosphere'
import { COLS, P_ATM_BAR } from '@/data/balance'
import { getFluidTotal } from '@/simulation/fluid/properties'
import {
  sampleAir,
  airStock,
  airId,
  withdrawAir,
  emitGas,
  setAirStock,
  partialPressure,
  setRoomOpening,
} from '@/simulation/environment/air'
import { stepMedia } from '@/simulation/environment/media'
import { updateIntakes } from '@/simulation/environment/intake'
import { stepVent } from '@/simulation/fluid/vent'
import { stepChamber } from '@/simulation/thermal/chamber'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { checkpoint } from './experiment'
import { restoreJson } from '@/persistence/json/restore'
import { serializeGame } from '@/persistence/json/serialize'
import { decodeEnvelope } from '@/persistence/codec/envelope'
import { encodeSaveString } from '@/persistence/codec/encode'
import { decodeBody } from '@/persistence/codec/decode'

function room(width = 1, height = 1, layers: 1 | 2 = 1) {
  const g = createGame()
  const config = atmospherePreset()
  config.layers = layers
  config.regions.push({ x: 5, y: 5, width, height, room: 1, opening: 0 })
  g.world.atmosphere = createAtmosphere(config)
  g.world.grid = makeEmptyGrid()
  initEnvTempGrid(g)
  return g
}
function fan() {
  return Object.assign(createBuilding('intake', 1), {
    powered: true,
    powerRatio: 1,
    blowMode: 'mixed',
    targetRpm: 1200,
    actualRpm: 1200,
  })
}
test('ENV-1 · 区域组分和逐格气量独立，混合取气按实际接收量扣减，关口与断电均停止', () => {
  const g = room()
  const cfg = atmospherePreset()
  cfg.regions.push({ x: 5, y: 5, width: 1, height: 1, volumeL: 4000, amountSL: 2000, tempC: 50 })
  g.world.atmosphere = createAtmosphere(cfg)
  const a = sampleAir(g, 5, 5)
  expect(a.pressure).toBeCloseTo((P_ATM_BAR * 0.5 * 323.15) / 298.15)
  expect(partialPressure(a, 'ar')).toBeCloseTo(a.pressure / 100)
  expect(sampleAir(g, 6, 5).amountSL).toBe(3600)
  const f = fan(),
    pipe = createBuilding('pipe', 1)
  setBuildingAt(g, 5, 5, f)
  setBuildingAt(g, 6, 5, pipe)
  updateIntakes(g, 1 / 6)
  expect(pipe.fluids).toEqual({ n2: 78, o2: 20, ar: 1, co2: 1 })
  expect(pipe.temp).toBeCloseTo(50)
  expect(sampleAir(g, 5, 5).amountSL).toBe(1900)
  pipe.closedMask = 15
  updateIntakes(g, 1 / 6)
  pipe.closedMask = 0
  f.powered = false
  updateIntakes(g, 0.05)
  expect(sampleAir(g, 5, 5).amountSL).toBe(1900)
  f.powered = true
  f.actualRpm = 1200
  pipe.fluids = { n2: 1e5 }
  updateIntakes(g, 0.1)
  expect(sampleAir(g, 5, 5).amountSL).toBe(1900)
})

test('ENV-2 · 两种未扰动背景在交界处扩散，封闭后气体不丢失，反转遍历顺序等价', () => {
  const g = room(2)
  const cfg = g.world.atmosphere.map
  cfg.regions.push(
    { x: 5, y: 5, width: 1, height: 1, fractions: { ar: 1 } },
    { x: 6, y: 5, width: 1, height: 1, fractions: { co2: 1 } },
  )
  g.world.atmosphere = createAtmosphere(cfg)
  const copy = room(2)
  copy.world.atmosphere = createAtmosphere(cfg)
  copy.world.atmosphere.interfaces = new Set([...copy.world.atmosphere.interfaces].reverse())
  expect(g.world.media.size).toBe(0)
  for (const game of [g, copy]) {
    stepMedia(game, 0.2)
    expect(sampleAir(game, 6, 5).fractions.ar).toBeGreaterThan(0)
    expect(sampleAir(game, 6, 5).amountSL).toBeCloseTo(3600)
    stepMedia(game, 15)
    expect(sampleAir(game, 6, 5).fractions.ar).toBeCloseTo(0.5, 3)
    expect(
      (airStock(sampleAir(game, 6, 5)).co2 ?? 0) + (airStock(sampleAir(game, 5, 5)).co2 ?? 0),
    ).toBeCloseTo(3600, 7)
    expect(sampleAir(game, 4, 5).fractions.co2).toBe(0.01)
  }
  expect(sampleAir(g, 5, 5)).toEqual(sampleAir(copy, 5, 5))
})

test('ENV-2 · 同组分压差驱动，极端抽空后不透支，重新打开屋顶后补入量可核对', () => {
  const g = room(2)
  const a = sampleAir(g, 5, 5)
  expect(withdrawAir(g, a, 1e6)).toBe(3600)
  expect(sampleAir(g, 5, 5)).toMatchObject({ pressure: 0, fractions: {}, amountSL: 0 })
  stepMedia(g, 0.2)
  expect(sampleAir(g, 5, 5).amountSL).toBeGreaterThan(3600 * 0.05)
  stepMedia(g, 20)
  expect(sampleAir(g, 5, 5).amountSL).toBeCloseTo(1800, 4)
  expect(sampleAir(g, 6, 5).pressure).toBeCloseTo(P_ATM_BAR / 2)
  setRoomOpening(g, 1, 1)
  stepMedia(g, 20)
  expect(sampleAir(g, 5, 5).amountSL).toBeCloseTo(3600, 2)
  for (const [k, v] of Object.entries(airStock(a))) {
    const field = g.world.atmosphere
    expect((field.imported[k] ?? 0) - (field.exported[k] ?? 0)).toBeCloseTo(v, 5)
  }
})

test('ENV-2 · 反转气流使下风向反转，风不穿过房间隔断', () => {
  for (const d of [1, 3] as const) {
    const g = room(5)
    const f = fan()
    f.blowMode = 'env'
    f.dir = d
    setBuildingAt(g, 7, 5, f)
    setAirStock(g, airId(g, 7, 5), { co2: 3600 }, 25)
    updateIntakes(g, 0.2)
    stepMedia(g, 0.2)
    const sign = d === 1 ? 1 : -1
    expect(sampleAir(g, 7 + sign, 5).fractions.co2).toBeGreaterThan(sampleAir(g, 7 - sign, 5).fractions.co2!)
    expect(g.world.atmosphere.flows.get(airId(g, 7, 5))!.dx * sign).toBeGreaterThan(0)
    expect(g.world.envWindBoost[5]![7 + 3 * sign]).toBe(0)
    stepMedia(g, 30)
    let co2 = 0
    for (let x = 5; x < 10; x++) co2 += airStock(sampleAir(g, x, 5)).co2 ?? 0
    expect(co2).toBeCloseTo(3744, 6)
  }
})

test('ENV-3 · 高背压时排放预览与实际一致，排不出的气体留在原管道', () => {
  const g = room()
  const v = createBuilding('vent', 0)
  const pipe = createBuilding('pipe', 1)
  pipe.fluids = { ar: 6000 }
  setBuildingAt(g, 5, 5, v)
  setBuildingAt(g, 4, 5, pipe)
  const preview = pushFluidToTarget(g, 5, 5, 1, pipe.fluids, 6000, 25, 'low', 1, 'preview')
  expect(sampleAir(g, 5, 5).amountSL).toBe(3600)
  expect(preview).toBeLessThan(6000)
  stepVent(g, 5, 5, v, 4)
  expect(sampleAir(g, 5, 5).pressure).toBeCloseTo(2.5)
  expect(pipe.fluids.ar).toBeCloseTo(6000 - preview)
  stepVent(g, 5, 5, v, 0.5)
  expect(pipe.fluids.ar).toBeCloseTo(6000 - preview)
  expect(g.world.boundaryFlow.exhaustSL).toBeCloseTo(preview)
})

test('ENV-3 · 火箱耗氧、缺氧降速、管道供风和惰性尾气与工质隔离', () => {
  const g = room()
  const f = createBuilding('furnace', 0)
  setBuildingAt(g, 5, 5, f)
  f.fuelBuf = [{ type: 'coal', temp: 25 }]
  stepChamber(g, 5, 5, f, 0.1)
  expect(airStock(sampleAir(g, 5, 5)).o2).toBeCloseTo(720 - 17)
  expect(f.thermal?.flue?.oxygenSLs).toBeCloseTo(170)
  f.chamberTemp = 600
  setAirStock(g, airId(g, 5, 5), { n2: 3500, o2: 100 }, 25)
  stepChamber(g, 5, 5, f, 0.1)
  expect(f.thermal?.flue?.products.co).toBeGreaterThan(0)
  expect(f.thermal?.flue?.oxygenSLs).toBeLessThan(170)
  setAirStock(g, airId(g, 5, 5), { n2: 3600 }, 25)
  const fuel = f.burnTimer
  stepChamber(g, 5, 5, f, 0.1)
  expect(f.burnTimer).toBe(fuel)
  f.ducted = true
  expect(pushFluidToTarget(g, 5, 5, 1, { o2: 20, ar: 80 }, 100, 25)).toBe(100)
  stepChamber(g, 5, 5, f, 0.1)
  expect(f.burnTimer).toBeCloseTo(fuel - 0.1)
  expect(f.gasesIn.ar).toBeUndefined()
  expect(airStock(sampleAir(g, 5, 5)).ar).toBeCloseTo(68)
  expect(getFluidTotal(f.fireAir ?? {})).toBeCloseTo(15)
  expect(airStock(sampleAir(g, 5, 5)).o2).toBeUndefined()
})

test('ENV-4 · 相同配比缺温不反应，达到点火温度后按反应物余量生成水蒸气并释放热量', () => {
  for (const temp of [25, 600]) {
    const g = room()
    const id = airId(g, 5, 5)
    setAirStock(g, id, { h2: 320, o2: 10, n2: 2000 }, temp)
    stepMedia(g, 0.2)
    const after = sampleAir(g, 5, 5)
    const stock = airStock(after)
    if (temp === 25) {
      expect(stock.o2).toBeCloseTo(10)
      expect(stock.steam).toBeUndefined()
    } else {
      expect(stock.steam).toBeCloseTo(20)
      expect(stock.o2 ?? 0).toBeCloseTo(0)
      expect(stock.h2).toBeCloseTo(300)
      expect(after.temp).toBeGreaterThan(temp)
      expect(g.world.atmosphere.flows.get(id)?.reaction).toBe('h2_combustion')
      stepMedia(g, 1)
      expect(airStock(sampleAir(g, 5, 5)).steam).toBeCloseTo(20)
    }
  }
})

test('ENV-4 · 高温逆水煤气变换吸热，未提供液体接收空间时不生成液相', () => {
  const g = room()
  const id = airId(g, 5, 5)
  setAirStock(g, id, { co2: 1800, h2: 1800 }, 800)
  stepMedia(g, 0.2)
  expect(g.world.atmosphere.flows.get(id)?.heat).toBeLessThan(0)
  expect(sampleAir(g, 5, 5).temp).toBeLessThan(800)
  expect(sampleAir(g, 5, 5).fractions.co).toBeGreaterThan(0)
  setAirStock(g, id, { co: 12000, h2: 24000 }, 400)
  stepMedia(g, 0.2)
  expect(sampleAir(g, 5, 5).fractions.ch3oh).toBeUndefined()
  expect(airStock(sampleAir(g, 5, 5)).h2).toBeCloseTo(24000)
})

test('ENV-4 · 同量冷、热排气将热差传给下风向，同时与地表换热', () => {
  const run = (t: number) => {
    const g = room(3)
    emitGas(g, 5, 5, { ar: 1 }, 600, t)
    g.world.atmosphere.jets.set(airId(g, 5, 5), { speed: 2, dir: 1 })
    stepMedia(g, 0.2)
    return { out: sampleAir(g, 6, 5).temp, ground: g.world.envTempGrid[5]![5]! }
  }
  const hot = run(120),
    cold = run(-20)
  expect(hot.out).toBeGreaterThan(25)
  expect(cold.out).toBeLessThan(25)
  expect(hot.ground).toBeGreaterThan(cold.ground)
})

test('ENV-6 · 上层与下层平分空间，热浮力加快交换，屋顶关闭时无垂直补气', () => {
  const run = (temp: number) => {
    const g = room(1, 1, 2)
    const a = sampleAir(g, 5, 5),
      b = sampleAir(g, 5, 5, 1)
    expect(a.volumeL + b.volumeL).toBe(3600)
    expect(a.amountSL + b.amountSL).toBe(3600)
    setAirStock(g, a.id, { n2: (1800 * 298.15) / (temp + 273.15) }, temp)
    setAirStock(g, b.id, { ar: 1800 }, 25)
    const before = sampleAir(g, 5, 5).amountSL
    stepMedia(g, 0.2)
    const top = airStock(sampleAir(g, 5, 5, 1)),
      base = airStock(sampleAir(g, 5, 5))
    expect((base.n2 ?? 0) + (top.n2 ?? 0)).toBeCloseTo(before)
    expect((base.ar ?? 0) + (top.ar ?? 0)).toBeCloseTo(1800)
    return (top.n2 ?? 0) / before
  }
  expect(run(260)).toBeGreaterThan(run(25))
  const g = room(1, 1, 2)
  for (const layer of [0, 1] as const) withdrawAir(g, sampleAir(g, 5, 5, layer), 1800)
  stepMedia(g, 1)
  expect(sampleAir(g, 5, 5, 1).amountSL).toBe(0)
  setRoomOpening(g, 1, 1)
  stepMedia(g, 0.2)
  expect(sampleAir(g, 5, 5, 1).amountSL).toBeGreaterThan(0)
  expect(sampleAir(g, 5, 5).amountSL).toBe(0)
  stepMedia(g, 0.2)
  expect(sampleAir(g, 5, 5).amountSL).toBeGreaterThan(0)
})

test('ENV-6 · 高低进排气和实体阻隔按真实所在层计算', () => {
  const g = room(3, 1, 2)
  const f = fan()
  f.highPort = true
  const pipe = createBuilding('pipe', 1)
  setBuildingAt(g, 5, 5, f)
  setBuildingAt(g, 6, 5, pipe)
  setAirStock(g, airId(g, 5, 5, 1), { ar: 1800 }, 25)
  updateIntakes(g, 1 / 6)
  expect(pipe.fluids).toEqual({ ar: 100 })
  expect(sampleAir(g, 5, 5).amountSL).toBe(1800)
  const v = createBuilding('vent', 0)
  v.highPort = true
  setBuildingAt(g, 7, 5, v)
  stepVent(g, 7, 5, v, 1)
  expect(sampleAir(g, 7, 5, 1).amountSL).toBe(1900)
  expect(sampleAir(g, 7, 5).amountSL).toBe(1800)

  const flow = (blocked: boolean) => {
    const g = room(2)
    setAirStock(g, airId(g, 5, 5), { ar: 3600 }, 25)
    if (blocked) setBuildingAt(g, 6, 5, createBuilding('tank', 1))
    stepMedia(g, 0.2)
    return sampleAir(g, 6, 5).fractions.ar!
  }
  expect(flow(true)).toBeLessThan(flow(false))
})

test('ENV-1/6 · JSON 和 PF 保留自定义背景、微量组分、真空、分层、供风与通风状态并继续模拟', async () => {
  const g = createGame()
  const map = ventilatedRoom()
  setupStarterFactory(g, 'F-2026', map)
  g.world.grid = makeEmptyGrid()
  setRoomOpening(g, 1, 0)
  const f = fan()
  f.highPort = true
  setBuildingAt(g, 8, 8, f)
  const furnace = createBuilding('furnace', 1)
  furnace.ducted = true
  furnace.fireAir = { ar: 21, steam: 14 }
  furnace.fireTemp = 70
  setBuildingAt(g, 25, 23, furnace)
  const id = 20 * COLS + 20
  setAirStock(g, id, {}, 25)
  setAirStock(g, id + UPPER_AIR, { ar: 20, n2: 1e-9 }, 97.35)
  g.world.atmosphere.jets.set(id + UPPER_AIR, { speed: 1, dir: 1 })
  stepMedia(g, 0.1)
  const copies = await checkpoint(g)
  for (const c of copies) {
    expect(c.world.atmosphere.map).toEqual(mapWithClosedRoof())
    expect(sampleAir(c, 20, 20).amountSL).toBe(0)
    expect(sampleAir(c, 20, 20, 1).temp).toBeCloseTo(97.35, 6)
    expect(airStock(sampleAir(c, 20, 20, 1)).n2).toBeCloseTo(1e-9, 12)
    expect(getBuildingAt(c, 8, 8)?.highPort).toBe(true)
    expect(getBuildingAt(c, 25, 23)).toMatchObject({
      ducted: true,
      fireAir: { ar: 21, steam: 14 },
      fireTemp: 70,
    })
  }
  for (const c of [g, ...copies]) stepMedia(c, 1.5)
  for (const c of copies) {
    const original = sampleAir(g, 20, 20, 1),
      resumed = sampleAir(c, 20, 20, 1)
    expect(resumed.amountSL).toBeCloseTo(original.amountSL, 6)
    expect(resumed.temp).toBeCloseTo(original.temp, 6)
    expect(resumed.fractions.ar).toBeCloseTo(original.fractions.ar!, 7)
  }
  function mapWithClosedRoof() {
    const cfg = ventilatedRoom()
    cfg.regions[0]!.opening = 0
    return cfg
  }
})

test('ENV-1 · 旧档气体按旧背景与地表温差恢复，新档拒绝非法库存、区域和被截断的尾部', async () => {
  const legacy = restoreJson(
    JSON.stringify({ buildings: [], media: [{ id: 8 * COLS + 8, fractions: { ar: 1 }, excess: 20 }] }),
  )
  expect(legacy.world.atmosphere.map.version).toBe(1)
  expect(sampleAir(legacy, 8, 8)).toMatchObject({ amountSL: 3600, temp: 45 })
  expect(sampleAir(legacy, 3, 3).fractions).toEqual({ o2: 0.21, n2: 0.79 })
  const save = serializeGame(legacy)
  for (const m of [
    { amountSL: -2 },
    { amountSL: 0 },
    { tempC: 5000 },
    { fractions: { water: 1 } },
    { id: UPPER_AIR },
  ]) {
    expect(() => restoreJson(JSON.stringify({ ...save, media: [{ ...save.media?.[0], ...m }] }))).toThrow()
  }
  const map = atmospherePreset()
  map.regions.push({ x: 40, y: 1, width: 10, height: 1 })
  expect(() => restoreJson(JSON.stringify({ ...save, atmosphere: { map } }))).toThrow()
  const body = await decodeEnvelope(await encodeSaveString(legacy))
  expect(() => decodeBody(body.subarray(0, -2))).toThrow()
})

test('ENV-3 · 冷热气体按各自热容计算排放上限，封闭房间无法向地图外越界泄压', () => {
  const g = room()
  for (const [key, temp] of [
    ['co2', 750],
    ['ar', -110],
  ] as const) {
    setAirStock(g, airId(g, 5, 5), { n2: 3400, ar: 200 }, 55)
    const input = { [key]: 100000 }
    const allowed = emitGas(g, 5, 5, input, 100000, temp, true)
    expect(emitGas(g, 5, 5, input, 100000, temp)).toBe(allowed)
    const a = sampleAir(g, 5, 5)
    expect(a.pressure).toBeCloseTo(2.5, 9)
    expect(a.amountSL).toBeCloseTo(3600 + allowed, 9)
  }
  const map = atmospherePreset()
  map.regions.push({ x: 0, y: 5, width: 1, height: 1, room: 1, opening: 0 })
  g.world.atmosphere = createAtmosphere(map)
  expect(emitGas(g, -1, 5, { ar: 1 }, 30, 25)).toBe(0)
  expect(emitGas(g, -1, 6, { ar: 1 }, 30, 25)).toBe(30)
  expect(g.world.atmosphere.exported.ar).toBe(30)
})

test('ENV-3 · 排烟空间不足时不消耗燃料，接通排烟管后可收集烟气', () => {
  const g = room()
  const f = createBuilding('furnace', 0)
  f.fuelBuf = [{ type: 'coal', temp: 25 }]
  setBuildingAt(g, 5, 5, f)
  setAirStock(g, airId(g, 5, 5), { o2: 2500, n2: 8500 }, 25)
  stepChamber(g, 5, 5, f, 0.1)
  const time = f.burnTimer
  expect(f.thermal?.flue).toMatchObject({ blocked: true, oxygenSLs: 0 })
  expect(airStock(sampleAir(g, 5, 5)).o2).toBeCloseTo(2500)
  setBuildingAt(g, 6, 5, createBuilding('pipe', 1))
  stepChamber(g, 5, 5, f, 0.1)
  expect(f.burnTimer).toBeCloseTo(time - 0.1)
  expect(f.gasOutBuf.co2).toBeCloseTo(17)
  expect(airStock(sampleAir(g, 5, 5)).o2).toBeCloseTo(2483)
})

test('ENV-6 · 密闭燃烧缺氧后停火不会自行恢复，重新通风才恢复', () => {
  const g = room()
  const f = createBuilding('furnace', 0)
  f.fuelBuf = [{ type: 'coal', temp: 25 }]
  setBuildingAt(g, 5, 5, f)
  for (let i = 0; i < 30; i++) {
    stepChamber(g, 5, 5, f, 0.2)
    stepMedia(g, 0.2)
  }
  const local = sampleAir(g, 5, 5)
  expect(local.fractions.o2).toBeLessThan(0.1)
  expect(local.fractions.co2).toBeGreaterThan(0.05)
  const before = airStock(local).o2
  stepMedia(g, 10)
  expect(airStock(sampleAir(g, 5, 5)).o2).toBeCloseTo(before!, 6)
  expect(g.world.atmosphere.imported).toEqual({})
  setRoomOpening(g, 1, 1)
  stepMedia(g, 10)
  expect(sampleAir(g, 5, 5).fractions.o2).toBeCloseTo(0.2, 4)
})

test('ENV-2/3 · 排烟十秒后的双点读数与两台鼓风机实际抽到的气体一致', () => {
  const g = room()
  g.world.atmosphere = createAtmosphere(atmospherePreset())
  const v = createBuilding('vent', 1)
  const pipe = createBuilding('insulated_pipe', 1)
  setBuildingAt(g, 10, 10, v)
  setBuildingAt(g, 9, 10, pipe)
  for (let i = 0; i < 300; i++) {
    pipe.fluids = { co2: 50 }
    stepVent(g, 10, 10, v, 1 / 30)
    stepMedia(g, 1 / 30)
  }
  const readings = [10, 11, 12, 23].map((x) => sampleAir(g, x, 10))
  if (process.env.PF_AIR_REPORT) console.table(readings.map((p) => p.fractions))
  expect(g.world.boundaryFlow.exhaustSL).toBeCloseTo(15000, 6)
  expect(readings[0]!.fractions.co2).toBeGreaterThan(readings[1]!.fractions.co2!)
  expect(readings[1]!.fractions.co2).toBeGreaterThan(readings[2]!.fractions.co2!)
  expect(readings[2]!.fractions.co2).toBeGreaterThan(readings[3]!.fractions.co2!)
  expect(readings[3]!.fractions.co2).toBeCloseTo(0.01, 6)
  for (const x of [11, 23]) {
    setBuildingAt(g, x, 10, Object.assign(fan(), { dir: 2 }))
    setBuildingAt(g, x, 11, createBuilding('pipe', 1))
  }
  updateIntakes(g, 0.1)
  for (const [i, x] of [
    [1, 11],
    [3, 23],
  ] as const) {
    const source = readings[i]!
    const target = getBuildingAt(g, x, 11)
    if (target?.type !== 'pipe') throw new Error('缺少进气管')
    for (const [k, n] of Object.entries(source.fractions)) expect(target.fluids[k]).toBeCloseTo(60 * n, 8)
    expect(sampleAir(g, x, 10).amountSL).toBeCloseTo(source.amountSL - 60, 7)
  }
})

test('ENV-2/6 · 高密度气体下沉，机械送风扰动稳定分层，顶窗与实体隔断各自限流', () => {
  function run(upperHeavy: boolean, forced: boolean) {
    const g = room(2, 1, 2)
    for (const x of [5, 6]) {
      setAirStock(g, airId(g, x, 5), upperHeavy ? { n2: 1800 } : { co2: 1800 }, 25)
      setAirStock(g, airId(g, x, 5, 1), upperHeavy ? { co2: 1800 } : { n2: 1800 }, 25)
    }
    if (forced) {
      const blower = fan()
      blower.blowMode = 'env'
      setBuildingAt(g, 5, 5, blower)
      updateIntakes(g, 0.2)
    }
    stepMedia(g, 0.2)
    const layers = [0, 1].map((high) =>
      [5, 6].reduce((n, x) => n + (airStock(sampleAir(g, x, 5, high ? 1 : 0)).co2 ?? 0), 0),
    )
    expect(layers[0]! + layers[1]!).toBeCloseTo(3600, 9)
    return upperHeavy ? layers[0]! : layers[1]!
  }
  expect(run(true, false)).toBeGreaterThan(run(false, false))
  expect(run(false, true)).toBeGreaterThan(run(false, false))
  const moved = (permeability: number) => {
    const g = room(2)
    const config = g.world.atmosphere.map
    config.regions[0]!.permeability = permeability
    g.world.atmosphere = createAtmosphere(config)
    setAirStock(g, airId(g, 5, 5), { ar: 3600 }, 25)
    stepMedia(g, 0.2)
    return airStock(sampleAir(g, 6, 5)).ar! - 36
  }
  expect(moved(0)).toBe(0)
  expect(moved(0.3)).toBeCloseTo(0.3 * moved(1), 9)
})

test('ENV-6 · 同量热烟气由上层排放时更快通过顶窗离开厂房，账目逐组分平衡', () => {
  const run = (high: boolean) => {
    const g = room(1, 1, 2)
    setRoomOpening(g, 1, 0.8)
    const vent = createBuilding('vent', 0)
    vent.highPort = high
    setBuildingAt(g, 5, 5, vent)
    const pipe = createBuilding('pipe', 1)
    pipe.fluids = { co2: 300 }
    pipe.temp = 180
    setBuildingAt(g, 6, 5, pipe)
    stepVent(g, 5, 5, vent, 0.2)
    stepMedia(g, 0.8)
    const a = g.world.atmosphere
    const low = airStock(sampleAir(g, 5, 5))
    const upper = airStock(sampleAir(g, 5, 5, 1))
    const removed = (a.exported.co2 ?? 0) - (a.imported.co2 ?? 0)
    expect(removed + low.co2! + upper.co2!).toBeCloseTo(336, 7)
    return removed
  }
  expect(run(true)).toBeGreaterThan(run(false))
})

test('ENV-3 · 汽轮机按出口绝对压力换算背压，背压解除前不扣入口气体', () => {
  const g = room()
  const b = createBuilding('turbine', 1)
  b.inFluids = { n2: 400 }
  b.inTemp = 320
  b.inPress = 0.2
  setBuildingAt(g, 4, 5, b)
  const id = airId(g, 5, 5)
  setAirStock(g, id, { n2: 5400 }, 25)
  stepTurbine(g, 4, 5, b, 0.1)
  expect(b.inFluids.n2).toBe(400)
  expect(b.lastFlowSLs).toBe(0)
  setAirStock(g, id, { n2: 3600 }, 25)
  stepTurbine(g, 4, 5, b, 0.1)
  expect(b.lastFlowSLs).toBeGreaterThan(0)
  expect(sampleAir(g, 5, 5).amountSL + b.inFluids.n2!).toBeCloseTo(4000, 8)
})

test('ENV-4 · 恒温改变局部氧分压，反应速率受到限制且移除氧气后停止', () => {
  function steam(o2: number) {
    const g = room()
    const id = airId(g, 5, 5)
    setAirStock(g, id, { n2: 2800 - o2, o2, h2: 800 }, 600)
    stepMedia(g, 0.2)
    return airStock(sampleAir(g, 5, 5)).steam ?? 0
  }
  expect(steam(0)).toBe(0)
  expect(steam(12)).toBeLessThan(steam(500))
  expect(steam(12)).toBeGreaterThan(0)
})

test('ENV-1/2 · 西风峡谷的同一台设备移动到另一背景，取气与存读档跟随所在格', async () => {
  const g = createGame()
  setupStarterFactory(g, 'F-2026', atmospherePreset('valley'))
  g.world.grid = makeEmptyGrid()
  const intake = fan()
  for (const [x, fraction] of [
    [3, 0.11],
    [12, 0.01],
  ] as const) {
    const pipe = createBuilding('pipe', 1)
    setBuildingAt(g, x, 5, intake)
    setBuildingAt(g, x + 1, 5, pipe)
    updateIntakes(g, 1 / 6)
    expect(pipe.fluids.co2).toBeCloseTo(100 * fraction, 8)
    setBuildingAt(g, x, 5, null)
    setBuildingAt(g, x + 1, 5, null)
  }
  stepMedia(g, 1)
  expect(sampleAir(g, 8, 5).fractions.co2).toBeGreaterThan(0.01)
  const copies = await checkpoint(g)
  for (const c of [g, ...copies]) stepMedia(c, 1)
  for (const c of copies) {
    expect(c.world.atmosphere.map.wind).toEqual({ dir: 1, speed: 0.65 })
    for (const x of [3, 8, 12]) {
      const before = sampleAir(g, x, 5),
        after = sampleAir(c, x, 5)
      expect(after.pressure).toBeCloseTo(before.pressure, 6)
      expect(after.fractions.co2).toBeCloseTo(before.fractions.co2!, 7)
    }
  }
})

test('ENV-2/6 · 极端压差与双层交错送风下不透支库存，逐组分总量保持', () => {
  const g = room(5, 5, 2)
  const ids: number[] = []
  for (const layer of [0, 1] as const)
    for (let y = 5; y < 10; y++)
      for (let x = 5; x < 10; x++) {
        const id = airId(g, x, y, layer)
        ids.push(id)
        setAirStock(
          g,
          id,
          id % 3 === 0 ? {} : { ar: id % 17, n2: id % 5 ? 1200 : 25000, co2: id % 700 },
          (id % 300) - 30,
        )
      }
  function totals() {
    const sums: Record<string, number> = {}
    for (const id of ids) {
      const a = sampleAir(g, id % COLS, Math.floor((id % UPPER_AIR) / COLS), id >= UPPER_AIR ? 1 : 0)
      expect(a.pressure).toBeGreaterThanOrEqual(0)
      expect(Number.isFinite(a.temp)).toBe(true)
      for (const [key, n] of Object.entries(airStock(a))) {
        expect(n).toBeGreaterThanOrEqual(0)
        sums[key] = (sums[key] ?? 0) + n
      }
    }
    return sums
  }
  const before = totals()
  for (let i = 0; i < 100; i++) {
    for (const id of ids) g.world.atmosphere.jets.set(id, { speed: 8, dir: ((i + id) % 4) as 0 | 1 | 2 | 3 })
    stepMedia(g, 0.2)
    if (!(i % 10)) {
      const result = totals()
      for (const [key, n] of Object.entries(before)) expect(result[key]).toBeCloseTo(n, 7)
    }
  }
  expect(g.world.atmosphere.imported).toEqual({})
  expect(g.world.atmosphere.exported).toEqual({})
})
