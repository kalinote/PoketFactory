import { test, expect } from 'vitest'
import { getBuildingPowerDemand } from '@/buildings/kinds'
import { generators, motors } from '@/data/components'
import { HEAT_TO_KW } from '@/data/balance'
import { formatPower, powerSummary } from '@/core/format'
import { stepSimulation } from '@/simulation/step'
import { pumpHead } from '@/simulation/fluid/head'
import { addLiquid } from '@/simulation/space/matter'
import { shell } from '@/world/space/edit'
import { UP } from '@/world/space/geometry'
import { drySite } from '../../scripts/metric-sites'
import { at, build, place, measureLab, run, sumWater, evaporatedWater } from './z-helpers'
import { row, charge, pipeAt, fillColumn } from './hyd-helpers'

test.each([1, 3, 6])('H7 %i 米水头驱动现有水轮，实测负载、低压级和停流滑行', (head) => {
  const { g, b, target } = row(head, 0, 'hydro_turbine', true)
  if (b.type !== 'hydro_turbine') throw Error()
  place(g, 2, 1, 0, 'terminal')
  const load = place(g, 2, 2, 0, 'intake')
  run(g, 1)
  const stage = b.runner!
  measureLab('H7 ' + head, {
    rate: stage.rate,
    drop: stage.inlet - stage.outlet,
    work: stage.work,
    power: b.genKW,
    used: b.energy?.usedKW,
  })
  expect(stage.rate).toBeGreaterThan(0)
  expect(stage.rate).toBeLessThanOrEqual(38)
  expect(stage.rate).toBeCloseTo(-target.rate!, 6)
  expect(stage.work).toBeCloseTo(stage.rate * (stage.inlet - stage.outlet) * 0.1, 6)
  expect(stage.work).toBeLessThanOrEqual(0.1 * 38 * head * 0.0981)
  expect(b.genKW).toBeGreaterThan(0)
  expect(b.genKW).toBeLessThanOrEqual(0.1 * 38 * head * 0.0981 * generators.hydro_turbine.efficiency)
  expect(g.world.powerState.totalSupply).toBe(b.genKW)
  expect(b.energy!.usedKW).toBeCloseTo(load.powerRatio * getBuildingPowerDemand(load), 8)
  if (head === 1) expect(formatPower(b.genKW)).toMatch(/^\d+W$/)
  target.opening = 0
  run(g, 4)
  expect(b.genKW).toBe(0)
  expect(b.runner?.rate).toBe(0)
  expect(g.world.powerState.totalSupply).toBe(0)
})

test('H7 等液面无持续取功 · 尾水升高减流', () => {
  const { g, b, target } = row(1, 1, 'hydro_turbine', true)
  if (b.type !== 'hydro_turbine') throw Error()
  run(g, 1)
  expect(b.genKW).toBe(0)
  fillColumn(g, 0, 0.8, 1)
  run(g, 1)
  const fast = b.runner!.rate
  expect(fast).toBeGreaterThan(0)
  const original = b.genKW
  addLiquid(g.world.space, at(4, 0, 1), { water: 950 }, 25)
  run(g, 1)
  expect(-target.rate!).toBeLessThan(fast)
  expect(b.genKW).toBeLessThan(original)
})

test('H7 外部泵接成封闭回路 · 物质守恒且同库存稳态不能净发电', () => {
  const g = drySite()
  const sump = at(1, -1)
  build(g, [
    ...shell(sump, 1, 1, 2).filter((p) => p.dir !== UP),
    { action: 'panel', material: 'iron', cell: sump, dir: 2, fitting: 'pipe' },
    { action: 'panel', material: 'iron', cell: sump, dir: 1, fitting: 'tap', height: 0 },
  ])
  addLiquid(g.world.space, sump, { water: 1550 }, 25)
  const pump = place(g, 1, -1, 0, 'pump', 2)
  const blade = place(g, 2, 0, 0, 'hydro_turbine')
  if (blade.type !== 'hydro_turbine' || pump.type !== 'pump') throw Error()
  const pipes = [at(1), at(3), at(3, -1), at(2, -1)]
  for (const [x, y] of [
    [1, 0],
    [3, 0],
    [3, -1],
    [2, -1],
  ] as const) {
    place(g, x, y, 0, 'pipe')
    charge(g, at(x, y))
  }
  place(g, 2, 1, 0, 'terminal')
  place(g, 1, 1, 0, 'solar')
  run(g, 3)
  const inventory = () =>
    sumWater(g) + evaporatedWater(g) + pipes.reduce((v, id) => v + pipeAt(g, id).volL, 0)
  const water = inventory(),
    rotor = blade.smoothKW!
  const heat = g.world.space.ledger.pumpHeat
  let gen = 0,
    draw = 0,
    shaft = 0,
    rotorWork = 0,
    motorHeat = 0,
    wheelHeat = 0,
    liquidHeat = 0,
    pipeLoss = 0,
    tailWork = 0
  for (let i = 0; i < 300; i++) {
    stepSimulation(g, 1 / 30)
    gen += blade.genKW / 30
    draw += (getBuildingPowerDemand(pump) * pump.powerRatio) / 30
    const power = pump.energy!
    shaft += power.workKW / 30
    rotorWork += blade.runner!.work / 30
    const line = pipeAt(g, at(1)).head!
    // Measure both losses from the pressure record, independently of
    // rotor generation. This also catches double spending a head drop.
    pipeLoss += (line.lossBar! * line.flowLS) / 10 / 30
    tailWork += ((pumpHead(pump.powerRatio) - line.availableBar!) * line.flowLS) / 10 / 30
    wheelHeat += blade.energy!.heatKW / 30
    motorHeat += power.heatKW / 30
    liquidHeat += (power.fluidHeatKW ?? 0) / 30
    expect(power.workKW).toBeLessThanOrEqual(motors.pump.efficiency * power.drawKW + 1e-8)
    expect(power.drawKW).toBeCloseTo(power.workKW + power.heatKW + (power.fluidHeatKW ?? 0), 8)
  }

  expect(blade.runner?.rate).toBeCloseTo(pump.lastWaterLS!, 4)
  // Account for the residual change of the discrete rotor's stored work
  // (one time constant minus the current step, in seconds).
  const deltaRotor = (blade.smoothKW! - rotor) * (1 / generators.hydro_turbine.spinRate - 1 / 30)
  const residual = draw - gen - wheelHeat - motorHeat - liquidHeat - pipeLoss - tailWork - deltaRotor
  measureLab('H7 loop', {
    gen,
    draw,
    shaft,
    rotorWork,
    liquidHeat,
    motorHeat,
    wheelHeat,
    pipeLoss,
    tailWork,
    deltaRotor,
    residual,
    stock: inventory(),
    rotor: blade.smoothKW,
  })
  expect(shaft).toBeCloseTo(rotorWork + pipeLoss + tailWork, 6)
  expect(tailWork).toBeGreaterThan(0)
  expect(pipeLoss).toBeGreaterThanOrEqual(0)
  expect(liquidHeat).toBeGreaterThan(0)
  expect((g.world.space.ledger.pumpHeat - heat) * HEAT_TO_KW).toBeCloseTo(liquidHeat, 6)
  expect(Math.abs(residual)).toBeLessThan(1e-5)
  expect(Math.abs(deltaRotor)).toBeLessThan(0.001)
  expect(inventory()).toBeCloseTo(water, 2)
  expect(gen).toBeGreaterThan(0)
  expect(gen + deltaRotor - draw).toBeLessThanOrEqual(0)
  expect(blade.runner!.pumpKW).toBe(15)
})

test.each([true, false])('H7 两台泵共用首段，仅运行中的泵取液和记功 · 北开 %s', (north) => {
  const { g, s, b, source, target, total } = row(0, 0, 'hydro_turbine', true)
  source.opening = 0
  build(
    g,
    [-1, 1].map((y) => ({ action: 'dig', cell: at(1, y, -1) })),
  )
  for (const y of [-1, 1]) addLiquid(s, at(1, y, -1), { water: 1700 }, 25)
  const top = place(g, 1, -1, 0, 'pump', 2)
  const bottom = place(g, 1, 1, 0, 'pump', 0)
  if (top.type !== 'pump' || bottom.type !== 'pump' || b.type !== 'hydro_turbine') throw Error()
  const [active, idle] = north ? ([top, bottom] as const) : ([bottom, top] as const)
  idle.manualStop = true
  place(g, 2, 1, 0, 'terminal')
  place(g, 3, 1, 0, 'solar')
  const before = sumWater(g) + total()
  run(g, 2)
  expect(active.lastWaterLS).toBeGreaterThan(0)
  expect(idle.lastWaterLS).toBe(0)
  expect(target.rate).toBeCloseTo(-active.lastWaterLS!, 5)
  expect(b.runner?.pumpKW).toBe(15)
  expect(b.runner?.pumpIds).toEqual([at(1, north ? -1 : 1)])
  expect(sumWater(g) + total() + evaporatedWater(g)).toBeCloseTo(before, 3)
})

test('H7 电网瓦级供需共用单位不会丢位，混合量级不省略单位', () => {
  expect(powerSummary(0.05, 0.1).caption).toBe('50 / 100W')
  expect(powerSummary(0.005, 0.015).caption).toBe('5 / 15W')
  expect(powerSummary(25, 0.1).caption).toBe('25kW / 100W')
  expect(powerSummary(0.0564, 3).caption).toBe('56W / 3kW')
  expect(powerSummary(25, 15).caption).toBe('25 / 15kW')
  expect(powerSummary(1500, 1000).caption).toBe('1.5 / 1MW')
})
