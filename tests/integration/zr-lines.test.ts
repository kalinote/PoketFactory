import { expect, test } from 'vitest'
import { isPipe } from '@/buildings/guards'
import { HEAT_PIPE_CAPACITY, P_ATM_BAR } from '@/data/balance'
import { stepPorts } from '@/simulation/space/ports'
import { injectLiquid, stepLiquids } from '@/simulation/space/liquid'
import { dischargePoint } from '@/simulation/environment/media'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { updatePipePressure } from '@/simulation/fluid/pipePressure'
import { stepTrap } from '@/simulation/fluid/trap'
import { stepVent } from '@/simulation/fluid/vent'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { transferFluids } from '@/simulation/fluid/flow'
import { liquidHead } from '@/simulation/fluid/liquids'
import { conductInclines } from '@/simulation/thermal/conduction'
import { buildingAt, liquidAt, DOWN } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { at, build, place, sumWater } from './z-helpers'
import { pit, route } from './zr-helpers'

test.each(['pipe', 'hp_pipe', 'insulated_pipe'] as const)(
  'ZR-5 %s 立管、坡管共用压差，逐层转移，无穿越、漏液和重复平接',
  (tool) => {
    const g = pit(4, 4)
    const r = route(g, 5, tool, 'bed')
    expect(r.commit(g)).toBe(true)
    const pipes = r.order!.ids.map((id) => {
      const b = buildingAt(g.world, id)
      if (!isPipe(b)) throw Error()
      return b
    })
    const first = pipes[0]!,
      second = pipes[1]!
    first.fluids = { ch3oh: 10, water: 10 }
    first.pressure = 1
    first.closedMask = 2
    stepPorts(g, 0.1)
    expect(second.volL).toBe(0)
    first.closedMask = 0
    const elevated = pit(2, 1, 3)
    expect(route(elevated, 3, tool).commit(elevated)).toBe(true)
    place(elevated, 1, 1, 0, tool)
    const beside = place(elevated, 1, 0, 0, tool),
      base = buildingAt(elevated.world, at())
    if (!isPipe(beside) || !isPipe(base)) throw Error()
    base.fluids = { water: 20 }
    base.pressure = 1
    transferFluids(elevated, 0.1)
    expect(beside.volL).toBe(0)
    expect(base.fluids.water).toBe(20)
    stepPorts(g, 0.1)
    expect(second.volL).toBeGreaterThan(0)
    expect(second.fluids.water).toBeCloseTo(second.fluids.ch3oh!)
    expect(pipes[2]!.volL).toBe(0)
    for (let i = 0; i < 3; i++) {
      pipes[i + 1]!.pressure = 1
      stepPorts(g, 0.1)
      expect(pipes[i + 2]!.volL).toBeGreaterThan(0)
      expect(pipes.reduce((n, b) => n + (b.fluids.water ?? 0), 0)).toBeCloseTo(10, 8)
      expect(pipes.reduce((n, b) => n + (b.fluids.ch3oh ?? 0), 0)).toBeCloseTo(10, 8)
    }
    expect(sumWater(g)).toBe(0)
  },
)
test('ZR-5 热管跨层双向传热、闭口隔断，没有流体库存', () => {
  const g = pit(2, 1, 3)
  const r = route(g, 3, 'heat_pipe')
  expect(r.commit(g)).toBe(true)
  const pipes = r.order!.ids.map((id) => {
    const b = buildingAt(g.world, id)
    if (b?.type !== 'heat_pipe') throw Error()
    return b
  })
  const first = pipes[0]!,
    last = pipes[3]!
  first.temp = 350
  const energy = () => pipes.reduce((n, b) => n + b.temp * HEAT_PIPE_CAPACITY, 0)
  const initial = energy()
  pipes[1]!.closedMask = 2
  conductInclines(g, 0.1)
  expect(pipes[1]!.temp).toBeGreaterThan(25)
  expect(pipes[2]!.temp).toBe(25)
  pipes[1]!.closedMask = 0
  for (let i = 0; i < 12; i++) conductInclines(g, 0.1)
  expect(last.temp).toBeGreaterThan(25)
  expect(energy()).toBeCloseTo(initial, 7)
  last.temp = 600
  conductInclines(g, 0.1)
  expect(last.temp).toBeLessThan(600)
  expect(g.world.space.liquids.size).toBe(0)
})
test('ZR-5 气体不受液柱静压影响，蒸气堵住上坡液管时提示', () => {
  const g = pit(2, 1, 3)
  const r = route(g, 3)
  expect(r.commit(g)).toBe(true)
  const [a, b] = r.order!.ids.map((id) => buildingAt(g.world, id))
  if (!isPipe(a) || !isPipe(b)) throw Error()
  a.fluids = { ar: 100 }
  a.pressure = 0.05
  stepPorts(g, 0.1)
  expect(b.volL).toBeGreaterThan(0)
  expect(a.volL + b.volL).toBeCloseTo(100)
  a.fluids = { water: 10 }
  a.pressure = 0.6
  stepPorts(g, 0.1)
  expect(a.flowWarning).toContain('管内有气')
  expect(a.fluids.water).toBe(10)
})
function overhang(z: number) {
  const g = pit(4, 3)
  if (z) build(g, [{ action: 'post', cell: at(0, 0, z) }])
  const src = place(g, 0, 0, z, 'pipe', 1)
  const out = place(g, 1, 0, z, 'steam_trap', 1)
  if (!isPipe(src) || out.type !== 'steam_trap') throw Error()
  src.fluids = { ar: 25 }
  src.held = { water: 40, ch3oh: 10 }
  src.pressure = 0.8
  syncLegacyFluidFields(src)
  const view = atLevel(g, z)
  const drain = () => stepTrap(view, 15, 20, out, 0.1)
  return { g, view, src, out, drain, s: g.world.space }
}
test('ZR-5 Z+2 悬挑排液，落水不穿过池顶，拆顶后落到底部，载气和余液保留', () => {
  const { g, s, drain, out, src } = overhang(2)
  const roof = Array.from({ length: 6 }, (_, i) => ({ cell: at(i), dir: DOWN as typeof DOWN }))
  build(
    g,
    roof.map((face) => ({ ...face, action: 'panel', material: 'iron', fitting: 'wall' })),
  )
  drain()
  expect(out.lastDrainLS).toBeCloseTo(250)
  expect(out.flowWarning).toContain('限流')
  expect(s.liquids.get(at(2, 0, 2))?.liters).toBeCloseTo(25)
  expect(src.held).toEqual({ water: 20, ch3oh: 5 })
  expect(src.fluids).toEqual({ ar: 25 })
  for (let i = 0; i < 80; i++) stepLiquids(g, 1 / 30)
  expect(sumWater(g)).toBeCloseTo(25, 7)
  for (const id of [at(2, 0, -1), at(2, 0, -2), at(2, 0, -3)]) expect(liquidAt(s, id)).toBe(0)
  build(
    g,
    roof.map((face) => ({ ...face, action: 'remove' })),
  )
  drain()
  for (let i = 0; i < 120; i++) stepLiquids(g, 1 / 30)
  expect(sumWater(g)).toBeCloseTo(50, 7)
  expect(liquidAt(s, at(2, 0, -3))).toBeGreaterThan(0)
  expect(src.fluids).toEqual({ ar: 25 })
  expect(s.ledger.pipeIn).toBeCloseTo(50)
})
test('ZR-5 排口背压按实际气压计算，减流、止流和复通', () => {
  const { g, src, out, drain } = overhang(1)
  const dst = at(2, 0, 1)
  const press = (gauge: number) => setAirStock(g, dst, { ar: 1000 * (1 + gauge / P_ATM_BAR) }, 25)
  press(1.2)
  drain()
  expect(out.lastDrainLS).toBe(0)
  expect(out.flowWarning).toContain('背压')
  expect(src.held?.water).toBe(40)
  press(0.79)
  drain()
  expect(out.lastDrainLS).toBeGreaterThan(0)
  expect(out.lastDrainLS).toBeLessThan(25)
  const left = src.held!.water!
  expect(left + out.lastDrainLS * 0.1 * 0.8).toBeCloseTo(40, 8)
  press(0)
  drain()
  expect(out.lastDrainLS).toBeCloseTo(250)
})
test('ZR-5 淹没排口按所在高度只扣一次液柱压力，自由落差不倒吸', () => {
  const { g, view, src, drain, out } = overhang(1)
  const id = at(2, 0, 1)
  expect(dischargePoint(view, 16, 20)?.head).toBeCloseTo(P_ATM_BAR)
  expect(injectLiquid(g, id, { water: 1000 }, 25, 10)).toBeCloseTo(1000)
  expect(injectLiquid(g, at(2, 0, 2), { water: 1000 }, 25, 10)).toBeCloseTo(1000)
  // Vent displaced gas independently to isolate the liquid head.
  setAirStock(g, at(2, 0, 3), { ar: 1000 }, 25)
  const gauge = liquidHead({ water: 1 }) * 2
  expect(dischargePoint(view, 16, 20)?.head).toBeCloseTo(P_ATM_BAR + gauge, 4)
  src.pressure = gauge - 0.01
  drain()
  expect(out.lastDrainLS).toBe(0)
  src.pressure = gauge + 0.7
  drain()
  expect(out.lastDrainLS).toBeCloseTo(250)
})
test('ZR-5 悬挑排气口排入当地气体，全淹无气相时保留库存', () => {
  const g = pit(3, 1)
  const b = place(g, 0, 0, 0, 'pipe', 1),
    vent = place(g, 1, 0, 0, 'vent', 1)
  if (!isPipe(b) || vent.type !== 'vent') throw Error()
  const id = at(1)
  const before = readAir(g, id).amountSL
  b.fluids = { ar: 100 }
  stepVent(g, 15, 20, vent, 1)
  expect(readAir(g, id).amountSL - before).toBeCloseTo(100)
  b.fluids = { ar: 50 }
  expect(injectLiquid(g, id, { water: 1000 }, 25, 10)).toBeCloseTo(1000)
  stepVent(g, 15, 20, vent, 1)
  expect(vent.stateTag).toContain('被淹')
  expect(b.fluids.ar).toBe(50)
})

test('ZR-7 低于仪表精度的少量冷凝液也能排向开口池，背压仍然有效', () => {
  const { view, src, drain, out, s } = overhang(0)
  src.held = undefined
  src.fluids = { water: 0.1 }
  updatePipePressure(view, 14, 20, src, 1 / 30, syncLegacyFluidFields(src))
  expect(src.pressure).toBeGreaterThan(0)
  expect(src.pressure).toBeLessThan(0.005)
  drain()
  expect(out.lastDrainLS).toBeGreaterThan(0)
  expect((src.fluids.water ?? 0) + s.ledger.pipeIn).toBeCloseTo(0.1, 8)
})
