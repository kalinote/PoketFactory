import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { getMissionPower } from '@/progression/power'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { stepSimulation } from '@/simulation/step'
import { stepCell } from '@/simulation/electricity/cell'
import { stepRegulator } from '@/simulation/electricity/regulator'
import { stepHydro } from '@/simulation/electricity/hydro'
import { stepTurbine } from '@/simulation/electricity/turbine'
import { checkpoint, experiment } from './experiment'

function setup() {
  const { g, x, y } = experiment(6, 5)
  const b = createBuilding('cell', 1)
  setBuildingAt(g, x + 2, y + 1, b)
  setBuildingAt(g, x + 2, y + 3, createBuilding('terminal', 0))
  function power(on: boolean) {
    for (const i of [1, 3]) setBuildingAt(g, x + i, y + 3, on ? createBuilding('solar', 0) : null)
    recomputePowerGrid(g)
  }
  function run(n = 1, dt = 0.1) {
    for (let i = 0; i < n; i++) if (stepCell(g, x + 2, y + 1, b, dt)) recomputePowerGrid(g)
  }
  return { g, x, y, b, power, run }
}

test('水电解共室混出，分极产气；低电压、缺电、积压与中途读档', async () => {
  for (const divided of [true, false]) {
    const { g, x, y, b, power, run } = setup()
    b.cellMode = 'electrolysis'
    b.divided = divided
    b.electrolyte = { water: 3, h2so4: 0.2 }
    b.biasV = 1
    const front = createBuilding('tank', 1),
      side = createBuilding('tank', 1)
    setBuildingAt(g, x + 3, y + 1, front)
    setBuildingAt(g, x + 2, y + 2, side)
    power(true)
    run(6)
    expect(b.stateTag).toContain('电压不足')
    expect(b.electrolyte.water).toBe(3)
    b.biasV = 1.8
    power(false)
    run(5)
    expect(b.electrolyte.water).toBe(3)
    power(true)
    run(5)
    expect(b.chargeKW).toBeCloseTo(40)
    expect(b.electrolyte.h2so4).toBe(0.2)
    expect(front.fluids.h2).toBeGreaterThan(0)
    expect((divided ? side : front).fluids.o2).toBeCloseTo((front.fluids.h2 ?? 0) / 2)
    expect((divided ? front : side).fluids.o2).toBeUndefined()
    b.closedMask = divided ? 4 : 2
    const left = b.electrolyte.water
    run(4)
    expect(b.electrolyte.water).toBe(left)
    expect(b.chargeKW).toBe(0)
    expect(b.stateTag).toContain('积压')
    for (const restored of await checkpoint(g)) {
      const c = getBuildingAt(restored, x + 2, y + 1)
      if (c?.type !== 'cell') throw Error('缺少槽体')
      expect(c.cellMode).toBe('electrolysis')
      expect(c.divided).toBe(divided)
      expect(getFluidTotal(c.splitGas ?? {})).toBeCloseTo(getFluidTotal(b.splitGas ?? {}), 3)
      expect(getFluidTotal(c.gasOutBuf)).toBeCloseTo(getFluidTotal(b.gasOutBuf), 3)
      c.closedMask = 0
      for (let i = 0; i < 5; i++) {
        stepCell(restored, x + 2, y + 1, c, 0.1)
        recomputePowerGrid(restored)
      }
      expect(c.chargeKW).toBeCloseTo(40)
      expect(c.electrolyte.water).toBeLessThan(left!)
    }
  }
})

test('电极口对不兼容混合物整股拒收，满载测试耗散不向电网或阶段记功', () => {
  const { g, x, y, b, run, power } = setup()
  const src = createBuilding('tank', 1)
  src.fluids = { h2: 200, n2: 400 }
  setBuildingAt(g, x + 1, y + 1, src)
  b.cathode = [{ type: 'coal', temp: 25 }]
  b.electrolyte = { h2so4: 1 }
  b.gasIn = { o2: 260 }
  power(false)
  run()
  expect(b.gasIn.h2).toBeUndefined()
  expect(src.fluids.h2).toBe(200)
  expect(b.flowWarning).toContain('N₂')
  src.fluids = {}
  b.gasIn = { h2: 520, o2: 260 }
  run()
  expect(b.genKW).toBe(0)
  expect(b.gasIn.h2).toBe(520)
  b.circuit = 'rated'
  run()
  expect(b.genKW).toBe(0)
  expect(b.testKW).toBeCloseTo(160)
  expect(b.energy?.heatKW).toBeGreaterThanOrEqual(160)
  expect(getMissionPower(g).cell).toBe(0)
  expect(g.world.powerState.totalSupply).toBe(0)
  b.circuit = 'grid'
  setBuildingAt(g, x, y + 2, createBuilding('cell', 1))
  for (let i = 0; i < 4; i++) setBuildingAt(g, x + i, y + 4, createBuilding('assembler', 0))
  recomputePowerGrid(g)
  run(3)
  expect(b.genKW).toBeCloseTo(140)
  expect(getMissionPower(g).cell).toBeCloseTo(140)
})

test('节流与气、液膨胀级互斥，高背压不取功，空地不排液', () => {
  const { g, x, y } = experiment(4, 3)
  const src = createBuilding('hp_pipe', 1),
    dest = createBuilding('pipe', 1)
  src.pressure = 6
  src.fluids = { n2: 600 }
  setBuildingAt(g, x, y, src)
  setBuildingAt(g, x + 2, y, dest)
  const reg = createBuilding('regulator', 1)
  reg.throttle = false
  stepRegulator(g, x + 1, y, reg, 0.1)
  expect(reg.genKW).toBe(0)
  expect(reg.stream?.flow).toBeGreaterThan(0)
  const rotor = createBuilding('turbine', 1)
  rotor.expander = true
  stepTurbine(g, x + 1, y, rotor, 0.1)
  expect(rotor.stream?.outlet).toBeLessThan(reg.stream!.outlet)
  expect(rotor.genKW).toBeGreaterThan(0)
  expect(rotor.lastThermalKW).toBe(0)
  const held = src.fluids.n2,
    poweredKW = rotor.genKW
  dest.pressure = 7
  stepTurbine(g, x + 1, y, rotor, 0.1)
  expect(src.fluids.n2).toBe(held)
  expect(rotor.lastPressKW).toBe(0)
  expect(rotor.genKW).toBeLessThan(poweredKW)
  for (let n = 0; n < 30; n++) stepTurbine(g, x + 1, y, rotor, 0.1)
  expect(rotor.genKW).toBe(0)
  expect(src.fluids.n2).toBe(held)
  const hydro = createBuilding('hydro_turbine', 1)
  src.fluids = { water: 10 }
  setBuildingAt(g, x + 2, y, null)
  stepHydro(g, x + 1, y, hydro, 0.1)
  expect(src.fluids.water).toBe(10)
  hydro.expander = true
  dest.fluids = {}
  dest.pressure = 0
  setBuildingAt(g, x + 2, y, dest)
  for (let i = 0; i < 2; i++) stepHydro(g, x + 1, y, hydro, 0.1)
  expect(hydro.lastFlowLS).toBeGreaterThan(0)
  expect(hydro.energy?.workKW).toBeGreaterThan(0)
  expect((src.fluids.water ?? 0) + (dest.fluids.water ?? 0)).toBeCloseTo(10)
})
test('铅酸极板接入四台组装机，实际带载 140 kW 持续 15 秒，断开负载即停', () => {
  const { g, x, y, b, power } = setup()
  g.progress.stageIndex = 4
  b.anode = [{ type: 'lead_ingot', temp: 25 }]
  b.cathode = [{ type: 'pbo2', temp: 25 }]
  b.electrolyte = { h2so4: 1.2 }
  b.cellMode = 'discharge'
  // Neither an isolated test load nor a cell wired for electrolysis may claim half this load.
  for (const [i, mode] of ['electrolysis', 'discharge'].entries()) {
    const idle = createBuilding('cell', 1)
    idle.anode = structuredClone(b.anode)
    idle.cathode = structuredClone(b.cathode)
    if (mode === 'electrolysis') idle.cellMode = mode
    else {
      idle.cellMode = 'discharge'
      idle.circuit = 'rated'
    }
    setBuildingAt(g, x + 1 + 2 * i, y + 1, idle)
  }
  for (let i = 0; i < 4; i++) setBuildingAt(g, x + i, y + 4, createBuilding('assembler', 0))
  power(false)
  for (let i = 0; i < 16 * 30; i++) stepSimulation(g, 1 / 30)
  expect(getMissionPower(g).cell).toBeCloseTo(140)
  expect(g.progress.stageProg.s5_cell).toBeCloseTo(15)
  setBuildingAt(g, x + 4, y + 4, createBuilding('assembler', 0))
  recomputePowerGrid(g)
  for (let i = 0; i < 5; i++) stepSimulation(g, 1 / 30)
  expect(b.genKW).toBeCloseTo(140)
  expect(getMissionPower(g).cell).toBe(0)
  for (let i = 0; i < 5; i++) setBuildingAt(g, x + i, y + 4, null)
  recomputePowerGrid(g)
  const used = b.pbRxnProg
  for (let i = 0; i < 30; i++) stepSimulation(g, 1 / 30)
  expect(b.pbRxnProg).toBeCloseTo(used)
  expect(b.genKW).toBe(0)
})
