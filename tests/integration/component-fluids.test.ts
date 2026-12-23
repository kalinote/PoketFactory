import { expect, test } from 'vitest'
import { getChamberStats } from '@/buildings/chambers'
import { createBuilding } from '@/buildings/factory'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { createGame } from '@/core/state'
import { makeEmptyGrid, setBuildingAt } from '@/world/grid'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { P_ATM_BAR } from '@/data/balance'
import { moduleLimits } from '@/data/membranes'
import { membraneFlux, stepMembrane } from '@/simulation/fluid/membrane'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { sendFluids } from '@/simulation/thermal/chamber/discharge'
import { collectGasOutlets } from '@/simulation/thermal/chamber/ports'
import { stepTurbine } from '@/simulation/electricity/turbine'
import { stepChamber } from '@/simulation/thermal/chamber'
import { transferFluids } from '@/simulation/fluid/flow'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import type { Amounts } from '@/core/types/material'

function blank() {
  const game = createGame()
  game.world.grid = makeEmptyGrid()
  game.world.obstacles = {}
  initEnvTempGrid(game)
  return game
}

test('顶口与扩展口只取实际接触的相，纯度是整股门槛，管桥不改变组分', () => {
  const game = blank()
  const tank = createBuilding('tank', 1),
    ext = createBuilding('tank_ext', 1)
  Object.assign(tank, {
    fluids: { o2: 21, n2: 79, water: 3, ch3oh: 1 },
    gasPress: 1,
    topPortMask: 1,
    portFilters: { 0: ['o2'] },
  })
  Object.assign(ext, { topPortMask: 2, portFilters: { 1: ['o2'] }, minPurity: { 1: 90 } })
  setBuildingAt(game, 5, 5, tank)
  setBuildingAt(game, 6, 5, ext)
  setBuildingAt(game, 7, 5, createBuilding('bridge', 0))
  const pipe = createBuilding('pipe', 1)
  setBuildingAt(game, 8, 5, pipe)
  expect(filterTankPortFluidMap(game, 5, 5, tank, tank, 0, tank.fluids)).toEqual({})
  expect(filterTankPortFluidMap(game, 5, 5, tank, tank, 2, tank.fluids)).toEqual({ water: 3, ch3oh: 1 })
  transferFluids(game, 1 / 30)
  expect(pipe.volL).toBe(0)
  expect(ext.flowWarning).toContain('79%')
  ext.minPurity = { 1: 20 }
  transferFluids(game, 1 / 160)
  expect(pipe.fluids.o2).toBeCloseTo(2.1)
  expect(pipe.fluids.n2).toBeCloseTo(7.9)
  expect(tank.fluids.n2).toBeCloseTo(71.1)
  expect(tank.fluids.water).toBe(3)
})

test('反应腔主动吸料、双出口和整股拒收，保留尚未投入反应的混合尾气', () => {
  const game = blank()
  const c = createBuilding('smelter', 1),
    src = createBuilding('tank', 1)
  const p1 = createBuilding('pipe', 0),
    p2 = createBuilding('pipe', 1)
  Object.assign(c, {
    gasOutMask: 3,
    solidOutMask: 4,
    portFilters: { 0: ['o2'] },
    gasOutBuf: { o2: 21, n2: 79 },
    targetTempC: 0,
  })
  Object.assign(src, { fluids: { o2: 21, n2: 79 }, gasPress: 1 })
  setBuildingAt(game, 6, 6, c)
  setBuildingAt(game, 5, 6, src)
  setBuildingAt(game, 6, 5, p1)
  setBuildingAt(game, 7, 6, p2)
  stepChamber(game, 6, 6, c, 1 / 30)
  expect(p1.volL).toBe(0)
  expect(p2.fluids.n2).toBeCloseTo(31.6)
  expect(src.fluids.n2).toBeCloseTo(55.3)
  c.portFilters = {}
  stepChamber(game, 6, 6, c, 1 / 30)
  for (const p of [p1, p2]) expect((p.fluids.o2 ?? 0) / p.volL).toBeCloseTo(0.21)
  const bad = { water: 1, molten_iron: 1 }
  const before = c.waterInL
  expect(pushFluidToTarget(game, 6, 6, 1, bad, 1, 30)).toBe(0)
  expect(c.waterInL).toBe(before)
})

test('相对渗透性、面积、温度与分压驱动空气、合成气和尾气分离', () => {
  const air = { o2: 21, n2: 79 }
  const flux = (gas: Amounts, temp = 25, area = 1) =>
    membraneFlux(gas, {}, 2, 0, temp, 'polymer', area, 650).permeate
  const enriched = flux(air)
  const x = (enriched.o2 ?? 0) / getFluidTotal(enriched)
  expect(x).toBeGreaterThan(0.21)
  // The permeate creates its own opposing partial pressure. This membrane
  // has an O2:N2 permeance ratio of 5:1. Both molar flows must satisfy it.
  const oxygenDrop = (P_ATM_BAR + 2) * 0.21 - P_ATM_BAR * x
  const nitrogenDrop = (P_ATM_BAR + 2) * 0.79 - P_ATM_BAR * (1 - x)
  expect(x / (1 - x)).toBeCloseTo((5 * oxygenDrop) / nitrogenDrop, 4)
  const compressed = membraneFlux(air, {}, 3, 0, 25, 'polymer', 1, 650).permeate
  expect((compressed.o2 ?? 0) / getFluidTotal(compressed)).toBeGreaterThan(0.4)
  expect(flux(air, 25, 2).o2).toBeCloseTo(2 * (enriched.o2 ?? 0))
  expect(flux(air, 125).o2).toBeGreaterThan(enriched.o2!)
  expect(membraneFlux(air, {}, 2, 2, 25, 'polymer', 1, 650).permeate).toEqual({})
  expect(membraneFlux(air, { o2: 1 }, 2, 1, 25, 'polymer', 1, 650).permeate.o2).toBeUndefined()
  const plain = membraneFlux(air, {}, 2, 0, 25, 'plain', 1, 650)
  for (const gas of [plain.permeate, plain.residue])
    expect((gas.o2 ?? 0) / getFluidTotal(gas)).toBeCloseTo(0.21)
  const syngas = membraneFlux({ h2: 1, co: 1 }, {}, 2, 0, 25, 'sieve', 1, 650)
  expect(syngas.permeate.h2).toBeGreaterThan(syngas.permeate.co!)
  expect(syngas.residue.co).toBeGreaterThan(syngas.residue.h2!)
  const tail = flux({ co2: 1, n2: 1 })
  expect(tail.co2).toBeGreaterThan(tail.n2!)
})

test('膜组件单侧堵塞有界停流，重新接通后两路总量逐组分守恒', () => {
  const game = blank()
  const src = createBuilding('hp_pipe', 1),
    m = createBuilding('membrane', 1)
  const front = createBuilding('tank', 1),
    side = createBuilding('hp_tank', 1)
  src.fluids = { o2: 210, n2: 790 }
  src.pressure = 4
  setBuildingAt(game, 4, 5, src)
  setBuildingAt(game, 5, 5, m)
  setBuildingAt(game, 6, 5, front)
  function run() {
    for (let i = 0; i < 120; i++) stepMembrane(game, 5, 5, m, 1 / 30)
  }
  run()
  expect(getFluidTotal(m.residue)).toBeCloseTo(moduleLimits.holdup)
  const left = getFluidTotal(src.fluids)
  run()
  expect(getFluidTotal(src.fluids)).toBeCloseTo(left)
  setBuildingAt(game, 5, 6, side)
  run()
  expect(getFluidTotal(src.fluids)).toBeLessThan(left)
  expect((front.fluids.o2 ?? 0) / front.volL).toBeGreaterThan(0.21)
  expect((side.fluids.n2 ?? 0) / side.volL).toBeGreaterThan(0.79)
  for (const [k, n] of Object.entries({ o2: 210, n2: 790 })) {
    const sum = [src.fluids, m.permeate, m.residue, front.fluids, side.fluids].reduce(
      (a, s) => a + (s[k] ?? 0),
      0,
    )
    expect(sum).toBeCloseTo(n, 7)
  }
})
test('共用炉膛的排气管满时停止燃烧，不绕过已连接的管线排烟，疏通后可再启动', () => {
  const g = blank()
  const b = createBuilding('furnace', 0)
  setBuildingAt(g, 5, 5, b)
  const pipe = createBuilding('pipe', 1)
  pipe.closedMask = 8
  setBuildingAt(g, 6, 5, pipe)
  b.activeFuelId = 'coal'
  b.burnTimer = 4
  b.gasOutBuf = { co2: getChamberStats(g, 5, 5).gasOutBlock }
  stepChamber(g, 5, 5, b, 0.1)
  expect(b.burnTimer).toBe(4)
  expect(b.thermal?.flue?.blocked).toBe(true)
  expect(b.thermal?.flue?.oxygenSLs).toBe(0)
  pipe.closedMask = 0
  for (let i = 0; i < 3; i++) stepChamber(g, 5, 5, b, 0.1)
  expect(pipe.fluids.co2).toBeGreaterThan(0)
  expect(b.burnTimer).toBeLessThan(4)
})

test('接到随流排空的短管后，分压反馈不引起渗透侧比例在相邻帧间振荡', () => {
  for (const dt of [1 / 60, 1 / 30, 0.1]) {
    let sweep: Amounts = {}
    for (let i = 0; i < 90; i++) {
      const { permeate, residue } = membraneFlux({ o2: 21, n2: 79 }, sweep, 2, 0, 25, 'polymer', 1, 650, dt)
      expect((permeate.o2 ?? 0) / getFluidTotal(permeate)).toBeCloseTo(0.39583, 4)
      expect(getFluidTotal(permeate) + getFluidTotal(residue)).toBeCloseTo(650)
      sweep = Object.fromEntries(Object.entries(permeate).map(([key, rate]) => [key, rate * dt]))
    }
  }
})

test.each([0, 1])('锅炉直连膨胀级，仅高压蒸汽按真实压力做功，经过 %i 座管桥', (bridges) => {
  const game = blank()
  const b = createBuilding('furnace', 1)
  b.backPressBar = 0
  b.gasOutMask = 2
  b.gasOutBuf = { steam: 200 }
  b.chamberTemp = 275
  setBuildingAt(game, 5, 5, b)
  const x = 6 + bridges
  if (bridges) setBuildingAt(game, 6, 5, createBuilding('bridge', 1))
  const turbine = createBuilding('turbine', 1)
  turbine.expander = true
  const pipe = createBuilding('pipe', 1)
  setBuildingAt(game, x, 5, turbine)
  setBuildingAt(game, x + 1, 5, pipe)
  const context = {
    game,
    b,
    x: 5,
    y: 5,
    isFurnace: true,
    targetT: 275,
    pFactor: 1,
    cStats: getChamberStats(game, 5, 5),
    dt: 1 / 30,
    chamberTiles: [{ x: 5, y: 5, obj: b }],
  }
  function step(bar: number) {
    b.chamberPress = bar
    sendFluids(context, collectGasOutlets(context))
    stepTurbine(game, x, 5, turbine, context.dt)
  }
  step(1)
  expect(turbine.genKW).toBe(0)
  expect(b.gasOutBuf.steam).toBe(200)
  step(5)
  expect(turbine.lastInPress).toBeCloseTo(5)
  expect(turbine.energy?.workKW).toBeGreaterThan(0)
  expect(pipe.fluids.steam).toBeGreaterThan(0)
  expect(
    getFluidTotal(turbine.inFluids ?? {}) + getFluidTotal(b.gasOutBuf) + getFluidTotal(pipe.fluids),
  ).toBeCloseTo(200)
})
