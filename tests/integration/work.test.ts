import { test, expect } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { drySite } from '../../scripts/metric-sites'
import { createGame } from '@/core/state'
import { motors, generators, pressureStages } from '@/data/components'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { stepHydro } from '@/simulation/electricity/hydro'
import { stepTurbine } from '@/simulation/electricity/turbine'
import { makeEmptyGrid, setBuildingAt } from '@/world/grid'
import {
  contactHeat,
  compression,
  expansion,
  hotExpansion,
  convertWork,
  type FlowState,
} from '@/simulation/thermal/physics'

const inlet: FlowState = { kind: 'gas', map: { n2: 100 }, total: 100, temp: 25, pressure: 0 }
test('压缩按实际压比和功率限流，压缩后立即回电不能产生额外的功', () => {
  const run = (p: number, power = 1) =>
    compression(inlet, p, pressureStages.compressor, motors.compressor, power)
  const full = run(4)
  expect(run(1).loadPerUnit).toBeLessThan(full.loadPerUnit)
  expect(run(4, 0).flow).toBe(0)
  expect(run(4, 0.5).flow).toBeCloseTo(full.flow / 2)
  const high = run(50)
  expect(high.flow).toBeLessThan(full.flow)
  expect(high.rejectedPerUnit).toBeGreaterThan(0)
  const recovered = expansion({ ...inlet, temp: high.outlet, pressure: 50 }, 0, false, -40)
  const spent = high.loadPerUnit * motors.compressor.ratedKW * motors.compressor.efficiency
  expect(recovered.unitWork).toBeLessThan(spent)
  // Expansion ended below the original inlet temperature. Restoring it to
  // 25 °C draws a measurable amount of sensible heat from the cold load.
  const absorbed = (recovered.unitWork * (inlet.temp - recovered.outlet)) / (high.outlet - recovered.outlet)
  expect(absorbed).toBeGreaterThan(0)
  expect(recovered.unitWork + high.rejectedPerUnit).toBeCloseTo(spent + absorbed, 10)
  const hot = { ...inlet, temp: full.outlet, pressure: 4 }
  const reverse = expansion(hot, 0, false, -40)
  expect(reverse.outlet).toBeCloseTo(25)
  expect(reverse.unitWork).toBeCloseTo(full.loadPerUnit * 25.5)
  const turbine = hotExpansion(hot, 0, pressureStages.turbine)
  expect(turbine.sensible).toBeCloseTo(0)
  expect(turbine.head).toBeCloseTo(reverse.unitWork)
  expect(expansion(hot, 0, true, -40).unitWork).toBe(0)
  expect(
    compression({ ...inlet, temp: 100 }, 4, pressureStages.compressor, motors.compressor, 1).flow,
  ).toBeLessThan(full.flow)
})

test('热交换与转子在零输入时不放大可用能量', () => {
  expect(contactHeat(100, 10, 10, 0, 1)).toBe(0)
  expect(contactHeat(100, 10, 10, 1e9, 1)).toBeCloseTo(500)
  expect(contactHeat(-100, 10, 20, 5, 1)).toBeCloseTo(-contactHeat(100, 20, 10, 5, 1))
  let rotor = 0,
    released = 0
  for (let i = 0; i < 240; i++) {
    const e = convertWork(i < 30 ? 20 : 0, rotor, 1 / 30, generators.turbine)
    rotor = e.rotorKW
    released += (e.generationKW + e.heatKW) / 30
  }
  expect(rotor).toBeCloseTo(0)
  expect(released).toBeCloseTo(20)
  const saturated = convertWork(1000, 0, 1, generators.regulator)
  expect(saturated.generationKW).toBeCloseTo(generators.regulator.ratedKW)
  expect(saturated.generationKW + saturated.heatKW).toBeCloseTo(1000)
  expect(saturated.rotorKW).toBeLessThan(1000)
})

function setup(metric = false) {
  const g = metric ? drySite() : createGame()
  g.world.grid = makeEmptyGrid()
  initEnvTempGrid(g)
  const src = createBuilding('hp_pipe', 1),
    dst = createBuilding('pipe', 1)
  setBuildingAt(g, 3, 4, src)
  setBuildingAt(g, 5, 4, dst)
  return { g, src, dst }
}
test.each([false, true])(
  'A11 叶轮能从混合液取功，不分离组分，堵塞不扣入料，恢复后按实际流量发电 · 米制 %s',
  (metric) => {
    const { g, src, dst } = setup(metric)
    src.fluids = { water: 10, ch3oh: 30 }
    src.pressure = 6
    const rotor = createBuilding('hydro_turbine', 1)
    dst.fluids = { o2: 50 }
    stepHydro(g, 4, 4, rotor, 1)
    expect(rotor.genKW).toBe(0)
    expect(src.fluids).toEqual({ water: 10, ch3oh: 30 })
    dst.fluids = {}
    stepHydro(g, 4, 4, rotor, 1)
    expect(rotor.genKW).toBeGreaterThan(0)
    expect(dst.fluids.ch3oh).toBeCloseTo(dst.fluids.water! * 3)
    expect(src.fluids.ch3oh! + dst.fluids.ch3oh!).toBeCloseTo(30)
    expect(rotor.energy!.workKW).toBeCloseTo(rotor.energy!.generationKW + rotor.energy!.heatKW)
  },
)
test.each([false, true])('A11 压力驱动冷气膨胀不会把气体加热，停止供气后不再持续发电 · 米制 %s', (metric) => {
  const { g, src, dst } = setup(metric)
  src.fluids = { o2: 500 }
  src.temp = 15
  src.pressure = 4
  const rotor = createBuilding('turbine', 1)
  stepTurbine(g, 4, 4, rotor, 0.1)
  expect(dst.temp).toBeLessThan(15)
  expect(rotor.genKW).toBeGreaterThan(0)
  src.fluids = {}
  for (let i = 0; i < 100; i++) stepTurbine(g, 4, 4, rotor, 0.1)
  expect(rotor.genKW).toBe(0)
  expect(rotor.energy?.heatKW).toBe(0)
})
