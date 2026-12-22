import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { FLUIDS } from '@/data/fluids'
import { setBuildingAt } from '@/world/grid'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { stepElectrolyzer } from '@/simulation/production/electrolyzer'
import { stepTurbine } from '@/simulation/electricity/turbine'
import { experiment } from './experiment'

test.each(['tank', 'pipe'] as const)('冷热来料在 %s 按实际接纳的质量和比热混合', (type) => {
  const vessel = createBuilding(type, 0)
  const water = FLUIDS.water.cp * FLUIDS.water.density
  const alcohol = FLUIDS.ch3oh.cp * FLUIDS.ch3oh.density
  vessel.fluids = { water: 1 }
  vessel.temp = 10
  expect(mixFluidMapInto(vessel, { ch3oh: 4 }, 1, 70)).toBe(1)
  expect(vessel.temp).toBeCloseTo((10 * water + 70 * alcohol) / (water + alcohol), 8)
  expect(vessel.fluids).toEqual({ water: 1, ch3oh: 1 })
  const reverse = createBuilding(type, 0)
  reverse.fluids = { ch3oh: 1 }
  reverse.temp = 70
  expect(mixFluidMapInto(reverse, { water: 1 }, 10, 10)).toBe(1)
  expect(reverse.temp).toBeCloseTo(vessel.temp, 8)
  expect(reverse.fluids).toEqual(vessel.fluids)
})

test('储罐扩展口的背压能阻止过流，首尾接同一罐不能回流发电', () => {
  const { g, x, y } = experiment()
  const rotor = createBuilding('turbine', 1)
  const inlet = createBuilding('tank', 0)
  inlet.fluids = { n2: 6000 }
  inlet.temp = 190
  inlet.gasPress = 3
  setBuildingAt(g, x, y, inlet)
  setBuildingAt(g, x + 1, y, rotor)
  setBuildingAt(g, x + 2, y, createBuilding('tank_ext', 1))
  const receiver = createBuilding('tank', 0)
  receiver.gasPress = 5
  setBuildingAt(g, x + 3, y, receiver)
  stepTurbine(g, x + 1, y, rotor, 0.1)
  expect(rotor.stateTag).toContain('背压')
  expect(rotor.genKW).toBe(0)
  expect(inlet.fluids.n2).toBe(6000)
  setBuildingAt(g, x + 3, y, null)
  for (let dx = 0; dx < 3; dx++) setBuildingAt(g, x + dx, y + 1, createBuilding('tank_ext', 1))
  stepTurbine(g, x + 1, y, rotor, 0.1)
  expect(rotor.genKW).toBe(0)
  expect(inlet.temp).toBe(190)
  expect(inlet.fluids.n2).toBe(6000)
  setBuildingAt(g, x + 2, y, createBuilding('pipe', 1))
  stepTurbine(g, x + 1, y, rotor, 0.1)
  expect(rotor.genKW).toBeGreaterThan(0)
  expect(inlet.fluids.n2).toBeLessThan(6000)
})

test('预检两侧接收条件，不向仅导热的换热器送气，也不单边消耗原料', () => {
  const { g, x, y } = experiment()
  const el = Object.assign(createBuilding('electrolyzer', 1), { powered: true, powerRatio: 1, waterInL: 1 })
  const receiver = createBuilding('cell', 1)
  const closed = createBuilding('heat_exchanger', 0)
  closed.fluidClosedMask = 1
  setBuildingAt(g, x + 1, y, receiver)
  setBuildingAt(g, x, y + 1, closed)
  stepElectrolyzer(g, x, y, el, 0.1)
  expect(el.energy?.drawKW).toBe(0)
  expect(el.waterInL).toBe(1)
  expect(receiver.gasIn).toEqual({})
  expect(closed.fluids).toEqual({})
  expect(el.pendingGas).toBeUndefined()
  closed.fluidClosedMask = 0
  stepElectrolyzer(g, x, y, el, 0.1)
  expect(receiver.gasIn.h2).toBeGreaterThan(0)
  expect(receiver.gasIn.h2).toBeCloseTo(closed.fluids.o2! * 2)
  expect(el.energy?.drawKW).toBeGreaterThan(0)
  expect(el.waterInL).toBeCloseTo(0.95)
})

test('多组分进料共享电解液容积，预检与实际送入量一致', () => {
  const { g, x, y } = experiment()
  const b = createBuilding('cell', 1)
  b.electrolyte = { water: 19 }
  setBuildingAt(g, x, y, b)
  const feed = { water: 1, h2so4: 3 }
  expect(pushFluidToTarget(g, x, y, 1, feed, 4, 25, 'low', 0, 'preview')).toBe(1)
  expect(b.electrolyte).toEqual({ water: 19 })
  expect(pushFluidToTarget(g, x, y, 1, feed, 4, 25)).toBe(1)
  expect(b.electrolyte).toEqual({ water: 19.25, h2so4: 0.75 })
  expect(pushFluidToTarget(g, x, y, 1, feed, 4, 25)).toBe(0)
})
