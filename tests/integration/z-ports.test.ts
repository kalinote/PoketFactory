import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import type { GameState } from '@/core/types/game'
import { P_ATM_BAR, PIPE_CAP_L } from '@/data/balance'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { transferFluids } from '@/simulation/fluid/flow'
import { getFluidTotal, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { demolishAt, evaluatePlacement } from '@/world/placement'
import { demolishBox } from '@/world/selection'
import { stepPorts, drainAt } from '@/simulation/space/ports'
import { GRAVITY_BAR as HEAD_BAR } from '@/simulation/fluid/liquids'
import { facePressure } from '@/simulation/space/liquid'
import { waterEquivalent, evaporatedWater, injectWater } from './z-helpers'
import { RoutePlan } from '@/world/plan'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { shell, type FaceEdit } from '@/world/space/edit'
import { DOWN, panelAt, siteOf, UP, liquidAt } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { at, build, lab, place, run, settle } from './z-helpers'

function pipe(g: GameState, id: number, fluids: Record<string, number> = {}, pressure = 0) {
  const { x, y, z } = siteOf(id)
  const b = createBuilding('pipe', 1)
  if (b.type !== 'pipe') throw Error('管道')
  b.fluids = fluids
  b.temp = 25
  b.pressure = pressure
  syncLegacyFluidFields(b)
  setBuildingAt(atLevel(g, z), x, y, b)
  return b
}
const joint: FaceEdit = { action: 'panel', cell: at(), dir: UP, fitting: 'pipe', material: 'iron' }

test('Z-3 穿板管送水按高差扣压，封板、拆竖管、阀门、堵塞和反向流', () => {
  const g = lab(),
    s = g.world.space
  build(g, [...shell(at(), 1, 1, 2), joint])
  const a = pipe(g, at(), { water: 12 }, HEAD_BAR - 0.01),
    b = pipe(g, at(0, 0, 1))
  stepPorts(g, 1 / 30)
  expect(b.volL).toBe(0)
  a.pressure = HEAD_BAR + 0.05
  stepPorts(g, 1 / 30)
  expect(b.volL).toBeCloseTo(1, 4)
  expect(a.volL + b.volL).toBeCloseTo(12)
  expect(panelAt(s, at(0, 0, 1), DOWN)?.rate).toBeCloseTo(30, 2)
  for (const e of [
    { ...joint, opening: 0 },
    { ...joint, fitting: 'wall' as const },
    { action: 'remove', cell: at(), dir: UP } as const,
  ]) {
    build(g, [e])
    stepPorts(g, 1 / 30)
    expect(b.volL).toBeCloseTo(1)
  }
  build(g, [joint])
  b.pressure = a.pressure
  stepPorts(g, 1 / 30)
  expect(b.volL).toBeLessThan(1)
  expect(a.volL + b.volL).toBeCloseTo(12)
  b.fluids = { n2: 5 }
  b.pressure = 0
  stepPorts(g, 1 / 30)
  expect(b.fluids).toEqual({ n2: 5 })
})

test('Z-3 封板切断平面自动连接，穿板口只送管内混合气', () => {
  const g = lab()
  const face: FaceEdit = { ...joint, dir: 1 }
  build(g, [...shell(at(), 2, 1, 1), { ...face, fitting: 'wall' }])
  const a = pipe(g, at(), { ar: 4, n2: 16 }, 1),
    b = pipe(g, at(1))
  setAirStock(g, at(), { o2: 1200 }, 25)
  setAirStock(g, at(1), {}, 25)
  transferFluids(g, 1 / 30)
  expect(b.volL).toBe(0)
  build(g, [face])
  stepPorts(g, 1 / 30)
  expect(b.volL).toBeGreaterThan(0)
  expect(b.fluids.ar! / b.volL).toBeCloseTo(0.2, 6)
  expect(a.fluids.n2! + b.fluids.n2!).toBeCloseTo(16, 6)
  settle(g, 3)
  expect(readAir(g, at(1)).amountSL).toBe(0)
  expect(readAir(g, at()).amountSL).toBeCloseTo(1200)
})

test('B3 顶阀与液下孔位的压力差等于其水头，同一供压能从高孔补进，低孔停流', () => {
  const g = lab()
  const top = at(0, 0, 1)
  const low: FaceEdit = { ...joint, dir: 3, fitting: 'inlet', height: 0 }
  const high: FaceEdit = { ...joint, dir: 1, fitting: 'inlet', height: 0.75 }
  build(g, [...shell(at(), 1, 1, 2), low, high])
  injectWater(g, at(), 1000, 25, 10)
  injectWater(g, top, 500, 25, 10)
  setAirStock(g, top, { n2: 500 }, 25)
  expect(facePressure(g, top, UP, 0)).toBeCloseTo(P_ATM_BAR, 8)
  expect(facePressure(g, at(), DOWN, 1)).toBeCloseTo(P_ATM_BAR + 1.5 * HEAD_BAR, 8)
  expect(facePressure(g, at(), 1, 0.75)).toBeCloseTo(P_ATM_BAR + 0.75 * HEAD_BAR, 8)
  const a = pipe(g, at(-1), { water: 10 }, 0.11)
  const b = pipe(g, at(1), { water: 10 }, 0.11)
  stepPorts(g, 1 / 30)
  expect(a.fluids.water).toBe(10)
  expect(b.fluids.water).toBeLessThan(10)
  expect(liquidAt(g.world.space, top) + b.fluids.water!).toBeCloseTo(510, 8)
})

test('B3 进水、底侧取水口高度与背压，露出后停水', () => {
  const g = lab(),
    s = g.world.space
  const outlet: FaceEdit = { ...joint, dir: 1, fitting: 'outlet', height: 0.2 }
  const inlet: FaceEdit = { ...joint, dir: 3, fitting: 'inlet' }
  build(g, [...shell(at(), 1, 1, 1), inlet, { ...outlet, opening: 0 }])
  const a = pipe(g, at(-1), { water: 10 }, 0.01)
  const b = pipe(g, at(1))
  injectWater(g, at(), 210, 25, 5)
  stepPorts(g, 0.2)
  expect(a.volL).toBeCloseTo(10)
  a.pressure = 1.4
  stepPorts(g, 0.2)
  expect(a.volL).toBe(0)
  expect(liquidAt(s, at())).toBeCloseTo(220)
  build(g, [outlet])
  b.pressure = 2
  stepPorts(g, 0.2)
  expect(b.volL).toBe(0)
  b.pressure = 0
  for (let i = 0; i < 60; i++) stepPorts(g, 1 / 30)
  expect(liquidAt(s, at())).toBeCloseTo(200, 5)
  expect(b.fluids.water).toBeCloseTo(20, 5)
  expect(s.ledger.pipeOut).toBeCloseTo(20, 5)
  expect(b.fluids.n2).toBeUndefined()
})

test('Z-5B 空腔进混合气，微量组分、双出口与真空库存守恒', () => {
  const g = lab(),
    s = g.world.space
  build(g, [
    ...shell(at(), 1, 1, 1),
    { ...joint, dir: 0, fitting: 'inlet' },
    { ...joint, dir: 1, fitting: 'outlet' },
    { ...joint, dir: 3, fitting: 'outlet' },
  ])
  const a = pipe(g, at(0, -1), { ar: 0.0002, n2: 15.9998, o2: 4 }, 2)
  const b = pipe(g, at(1)),
    c = pipe(g, at(-1))
  setAirStock(g, at(), {}, 25)
  stepPorts(g, 1 / 30)
  expect(a.volL).toBe(0)
  expect(readAir(g, at()).amountSL).toBeCloseTo(20, 6)
  expect(s.ledger.gasIn).toBeCloseTo(20, 6)
  setAirStock(g, at(), { ar: 0.012, n2: 959.988, o2: 240 }, 25)
  stepPorts(g, 1 / 30)
  expect(readAir(g, at()).pressure).toBeGreaterThan(P_ATM_BAR)
  for (const dest of [b, c]) {
    expect(getFluidTotal(dest.fluids)).toBeGreaterThan(0)
    expect(dest.fluids.o2! / dest.volL).toBeCloseTo(0.2, 6)
    expect(dest.fluids.ar! / dest.volL).toBeCloseTo(0.00001, 9)
  }
  expect(readAir(g, at()).amountSL + b.volL + c.volL).toBeCloseTo(1200, 7)
  expect(s.ledger.gasOut).toBeCloseTo(b.volL + c.volL, 7)
})

test('Z-3 三级提升，封住中段保压，重开后上罐进水，断电后只剩管内余量', { timeout: 90000 }, () => {
  const g = lab(3600),
    s = g.world.space
  const link = (z: number): FaceEdit => ({ ...joint, cell: at(0, 0, z) })
  build(g, [
    ...shell(at(), 1, 1, 4),
    ...shell(at(-1), 1, 1, 1).filter((p) => p.dir !== UP),
    { ...joint, dir: 3 },
    link(0),
    link(1),
    link(2),
    { ...link(3), dir: 1 },
    { ...joint, cell: at(1, 0, 3), dir: DOWN, fitting: 'wall' },
  ])
  injectWater(g, at(-1), 3300, 25, 10)
  const pump = place(g, -1, 0, 0, 'pump')
  place(g, 0, 1, 0, 'terminal')
  place(g, -1, 1, 0, 'solar')
  const pipes = Array.from({ length: 4 }, (_, z) => {
    const b = place(g, 0, 0, z, 'pipe')
    if (b.type !== 'pipe') throw Error('未放置管道')
    return b
  })
  const tank = place(g, 1, 0, 3, 'tank')
  if (tank.type !== 'tank' || pump.type !== 'pump') throw Error('未连接泵与罐')
  const total = () =>
    liquidAt(s, at(-1)) +
    evaporatedWater(g) +
    waterEquivalent(tank.fluids) +
    pipes.reduce((sum, p) => sum + waterEquivalent(p.fluids, p.held), 0)
  run(atLevel(g, -3), 6)
  const wet = tank.volL
  expect(wet).toBeGreaterThan(100)
  build(g, [{ ...link(1), opening: 0 }])
  run(g, 3)
  expect(panelAt(s, link(1).cell, UP)?.rate).toBe(0)
  expect(pipes[0]!.pressure - pipes[1]!.pressure).toBeCloseTo(HEAD_BAR, 4)
  expect(total()).toBeCloseTo(3300, 5)
  build(g, [link(1)])
  run(g, 4)
  expect(tank.volL).toBeGreaterThan(wet + 100)
  expect(demolishAt(g, 13, 21)).toBe(true)
  const left = liquidAt(s, at(-1)) + evaporatedWater(g)
  run(g, 10)
  expect(pump.lastWaterLS).toBe(0)
  expect(liquidAt(s, at(-1)) + evaporatedWater(g)).toBeCloseTo(left, 7)
  expect(total()).toBeCloseTo(3300, 5)
  const stopped = waterEquivalent(tank.fluids)
  run(g, 3)
  expect(waterEquivalent(tank.fluids)).toBeCloseTo(stopped, 3)
  expect(total()).toBeCloseTo(3300, 5)
})

test('Z-7 满管保护覆盖单拆、批拆与改桥，排入空间再拆不丢量', () => {
  const g = lab(),
    s = g.world.space
  build(g, shell(at(), 2, 1, 1))
  const a = pipe(g, at(), { water: 65 })
  const b = pipe(g, at(1), { n2: 15, ar: 5 })
  expect(demolishAt(g, 14, 20)).toBe(false)
  expect(demolishBox(g, { x1: 14, y1: 20, x2: 15, y2: 20 })).toBeNull()
  expect(evaluatePlacement(g, 14, 20, 'bridge').ok).toBe(false)
  const prior = readAir(g, at(1))
  expect(drainAt(g, at())).toContain('65 L')
  expect(liquidAt(s, at())).toBeCloseTo(65)
  expect(a.volL).toBe(0)
  // Water displaced a parcel towards the adjacent column.
  const before = readAir(g, at(1))
  expect(before.amountSL).toBeGreaterThanOrEqual(prior.amountSL)
  b.pressure = 1.5
  expect(drainAt(g, at(1))).toContain('20 SL')
  const after = readAir(g, at(1))
  expect(after.amountSL).toBeCloseTo(before.amountSL + 20)
  expect((after.fractions.ar ?? 0) * after.amountSL).toBeCloseTo(
    (before.fractions.ar ?? 0) * before.amountSL + 5,
  )
  expect(demolishBox(g, { x1: 14, y1: 20, x2: 15, y2: 20 })?.count).toBe(2)
  expect(liquidAt(s, at())).toBeCloseTo(65)
})

test('Z-3 多管口同时请求等分余量，新到的气团下一步才会穿过第二块板', () => {
  const g = lab()
  build(g, [
    ...shell(at(-1), 4, 1, 1),
    ...[-1, 0, 1].map((x) => ({ ...joint, cell: at(x), dir: 1 as const })),
  ])
  const west = pipe(g, at(-1))
  const src = pipe(g, at(), { n2: 6, ar: 4 }, 3)
  const east = pipe(g, at(1), {}, 1)
  const end = pipe(g, at(2))
  stepPorts(g, 1 / 30)
  expect(west.volL).toBeCloseTo(5, 6)
  expect(east.volL).toBeCloseTo(5, 6)
  expect(src.volL).toBeCloseTo(0, 6)
  expect(end.volL).toBe(0)
  expect(west.fluids.ar).toBeCloseTo(2, 6)
  expect(east.fluids.ar).toBeCloseTo(2, 6)
  stepPorts(g, 1 / 30)
  expect(end.volL).toBeGreaterThan(0)
  expect([west, east, src, end].reduce((n, b) => n + b.volL, 0)).toBeCloseTo(10, 6)
})

test('Z-3 进出管同时传热只输出旧批次，多来源按下游剩余容量分配', () => {
  const g = lab()
  build(g, [...shell(at(-1), 3, 1, 1), { ...joint, dir: 1 }, { ...joint, dir: 3 }])
  const a = pipe(g, at(-1), { n2: 40 }, 3)
  const b = pipe(g, at(), { ar: 10 }, 1.5)
  const c = pipe(g, at(1))
  a.temp = 150
  b.temp = 30
  stepPorts(g, 1 / 30)
  expect(c.fluids.n2).toBeUndefined()
  expect(c.fluids.ar).toBeCloseTo(6, 6)
  expect(c.temp).toBeCloseTo(30, 5)
  expect(b.temp).toBeGreaterThan(30)
  expect(b.fluids.n2).toBeCloseTo(24, 5)
  expect(b.fluids.ar).toBeCloseTo(4, 5)
  expect(a.volL + b.volL + c.volL).toBeCloseTo(50, 6)

  const left = pipe(g, at(-1), { water: 10 }, 3)
  const right = pipe(g, at(1), { water: 10 }, 3)
  const mid = pipe(g, at(), { water: PIPE_CAP_L - 2 })
  stepPorts(g, 1 / 30)
  expect(mid.volL).toBeCloseTo(PIPE_CAP_L, 6)
  expect(left.volL).toBeCloseTo(9, 6)
  expect(right.volL).toBeCloseTo(9, 6)
})

test('Z-5B 同高孔各取一半可排出的水，阀门水流单位不被换气时钟覆盖', () => {
  const g = lab(),
    s = g.world.space
  build(g, [
    ...shell(at(), 1, 1, 1),
    { ...joint, dir: 1, fitting: 'outlet', height: 0.2 },
    { ...joint, dir: 3, fitting: 'outlet', height: 0.2 },
  ])
  const a = pipe(g, at(-1)),
    b = pipe(g, at(1))
  injectWater(g, at(), 202, 25, 12)
  stepPorts(g, 1 / 30)
  expect(a.volL).toBeCloseTo(1)
  expect(b.volL).toBeCloseTo(1)
  expect(liquidAt(s, at())).toBeCloseTo(200)
  build(g, [{ ...joint, dir: 1, fitting: 'valve' }])
  settle(g, 0.2)
  const p = panelAt(s, at(), 1)!
  expect(p.medium).toBe('liquid')
  expect(p.rate).toBeGreaterThan(0)
})

test('Z-7 施工计划不能跨层提交，含凝固物的管道不可撤销，换阀保留各相', () => {
  const g = lab()
  build(g, shell(at(), 3, 1, 1))
  const route = new RoutePlan(g, 'pipe')
  route.add({ x: 14, y: 20 }, { x: 16, y: 20 })
  expect(route.commit(atLevel(g, 1))).toBe(false)
  const undo = route.commitWithUndo(g)
  const tube = getBuildingAt(g, 15, 20)
  if (tube?.type !== 'pipe') throw Error('缺少管道')
  tube.temp = -10
  tube.frozen = { water: 5 }
  expect(undo?.()).toBe(false)
  tube.held = { steam: 0.003 }
  expect(demolishAt(g, 15, 20)).toBe(false)
  const valve = place(g, 1, 0, 0, 'valve')
  expect(valve).toMatchObject({ temp: -10, frozen: { water: 5 }, held: { steam: 0.003 } })
  expect(demolishAt(g, 15, 20)).toBe(false)
})

test('Z-7 停机轮机保留进口余汽，排到本格后才能拆除', () => {
  const g = lab()
  build(g, shell(at(), 1, 1, 1))
  setAirStock(g, at(), {}, 25)
  const gen = place(g, 0, 0, 0, 'turbine')
  if (gen.type !== 'turbine') throw Error('轮机')
  gen.inFluids = { steam: 38, n2: 2 }
  gen.inTemp = 132
  gen.inPress = 0.9
  expect(demolishBox(g, { x1: 14, x2: 14, y1: 20, y2: 20 })).toBeNull()
  expect(demolishAt(g, 14, 20)).toBe(false)
  expect(drainAt(g, at())).toContain('40 SL')
  const air = readAir(g, at())
  expect(air.temp).toBeCloseTo(132)
  expect(air.fractions.steam).toBeCloseTo(0.95)
  expect(air.amountSL).toBeCloseTo(40)
  expect(g.world.space.ledger.steamIn).toBeCloseTo(38)
  expect(gen.inFluids).toBeUndefined()
  expect(demolishAt(g, 14, 20)).toBe(true)
  expect(readAir(g, at()).amountSL).toBeCloseTo(40)
})
