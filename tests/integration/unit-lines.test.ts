import { expect, test } from 'vitest'
import { drySite } from '../../scripts/metric-sites'
import { at, build, place } from './z-helpers'
import { pit, route } from './zr-helpers'
import { isPipe, isBelt } from '@/buildings/guards'
import { buildingAt, heightOf, UP } from '@/world/space/geometry'
import { pathMetrics, MAX_SPAN, REACH } from '@/world/space/lines'
import { estimatePressure } from '@/world/routing/estimate'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { pressureAlong, pipeSpan, pumpHead } from '@/simulation/fluid/head'
import { transferFluids } from '@/simulation/fluid/flow'
import { propagateSpatialPressure } from '@/simulation/fluid/pressure'
import { pipeLiquidRate } from '@/simulation/fluid/liquids'
import { stepPorts } from '@/simulation/space/ports'
import { stepSimulation } from '@/simulation/step'
import { addLiquid } from '@/simulation/space/matter'
import { METRIC, segmentLength, resistanceLength, stepLength, SLOPE_DEG } from '@/data/scale'
import { FLUIDS } from '@/data/fluids'
import { getEnvTemp, getTileThermalCap } from '@/simulation/environment/temperature'
import { BELT_SPEED, HEAT_PIPE_CAPACITY } from '@/data/balance'
import { RELAY_RANGE, TERMINAL_LINK_RANGE, TERMINAL_SUPPLY_RADIUS } from '@/data/buildings'
import { plateCapacity, plateConductance } from '@/data/structure'
import { shell } from '@/world/space/edit'
import { retainedHeat, conductInclines } from '@/simulation/thermal/conduction'
import { wallContacts } from '@/simulation/thermal/immersion'
import { expansion, convertWork } from '@/simulation/thermal/physics'
import { generators } from '@/data/components'

test('A8 静压只受高差影响，沿程按实长；额定上限最后计算', () => {
  const s = drySite().world.space
  expect(pressureAlong({ water: 1 }, 2.8, 3, 0, 3)).toBeCloseTo(2.5057, 8)
  for (const [dir, dz, bridges, meters, gauge] of [
    [1, 0, 0, 1.5, 2.76],
    [UP, 1, 0, 1, 2.6752],
    [1, 1, 0, Math.sqrt(3.25), 2.6538],
    [1, -1, 0, Math.sqrt(3.25), 2.85],
    [1, 0, 7, 12, 2.48],
  ] as const) {
    const length = segmentLength(s, dir, dz, bridges)
    expect(length).toBeCloseTo(meters, 9)
    const pressure = pressureAlong({ water: 80 }, 2.8, dz, 200, length / 1.5)
    expect(pressure).toBeCloseTo(gauge, 3)
    const dp = 2.8 - pressure - 0.0981 * dz
    expect(pipeLiquidRate(dp, 1, 2.8, 1200, length / 1.5)).toBeCloseTo(200, 8)
    expect(pipeLiquidRate(1, 1, 2.8, 1200, length / 1.5)).toBe(300)
  }
  expect(segmentLength(s, 1, 3)).toBeCloseTo(3.802775637732, 9)
})

function prime(g: ReturnType<typeof pit>, ids: number[], flow: number, key = 'water') {
  const pipes = ids.map((id) => {
    const b = buildingAt(g.world, id)
    if (!isPipe(b) && b?.type !== 'valve') throw Error('未找到管道')
    b.fluids = { [key]: 80 }
    b.temp = 25
    b.pressure = 0
    b.lastFlowLS = flow
    syncLegacyFluidFields(b)
    return b
  })
  pipes[0]!.pressure = 2.8
  propagateSpatialPressure(g, [ids[0]!])
  return pipes
}

test.each(['pipe', 'insulated_pipe', 'hp_pipe'] as const)('A8 %s 三层斜坡，正反运行不重复限流', (tool) => {
  const g = pit(2, 1, 3, drySite())
  const order = route(g, 3, tool)
  expect(order.commit(g)).toBe(true)
  const { ids } = order.order!
  for (const way of [ids, [...ids].reverse()]) {
    const result = pathMetrics(g.world.space, way)
    expect(result.length).toBeCloseTo(3 * Math.sqrt(3.25), 8)
    for (const key of ['water', 'ch3oh', 'molten_copper']) {
      const still = prime(g, way, 0, key)
      const dz = heightOf(way.at(-1)!) - heightOf(way[0]!)
      expect(still.at(-1)!.pressure).toBeCloseTo(2.8 - 0.0981 * dz * FLUIDS[key]!.density, 7)
      stepPorts(g, 1 / 30)
      expect(still.every((b) => b.volL === 80)).toBe(true)
    }
    const full = prime(g, way, 200)
    stepPorts(g, 1 / 30)
    expect((80 - full[0]!.volL) * 30).toBeCloseTo(200, 5)
    expect((full.at(-1)!.volL - 80) * 30).toBeCloseTo(200, 5)
    expect(full.reduce((n, b) => n + b.volL, 0)).toBeCloseTo(320, 6)
  }
})

test('A8 实际泵供水，三层跨坑预览与稳定压差一致', () => {
  const g = pit(7, 4, 3, drySite())
  build(g, [{ action: 'dig', cell: at(-1, 0, -1) }])
  addLiquid(g.world.space, at(-1, 0, -1), { water: 1800 }, 25)
  place(g, -1, 0, 0, 'pump', 1)
  place(g, -1, 1, 0, 'terminal')
  place(g, -2, 1, 0, 'solar')
  const order = route(g, 8)
  const preview = estimatePressure(g, order.order!)
  expect(preview?.flow).toBeCloseTo(200, 6)
  expect(order.commit(g)).toBe(true)
  const full = prime(g, order.order!.ids, 200)
  const expected = 2.8 - 3 * 0.0981 - 0.04 * (5 + (3 * Math.sqrt(3.25)) / 1.5)
  expect(full.at(-1)!.pressure).toBeCloseTo(expected, 7)
  expect(preview?.remaining).toBeCloseTo(expected, 7)
  const valve = pipeSpan(g.world.space, 1, 1, full[0]!, full[1]!, 0.5)
  expect(valve.lossLength).toBeCloseTo((2 * Math.sqrt(3.25)) / 1.5, 8)
})

test('A8 半开阀限制整条串联管，关闭时预览和求解器均拒绝输送', () => {
  const g = pit(1, 1, 0, drySite())
  build(g, [{ action: 'dig', cell: at(-1, 0, -1) }])
  addLiquid(g.world.space, at(-1, 0, -1), { water: 1800 }, 25)
  place(g, -1, 0, 0, 'pump', 1)
  place(g, -1, 1, 0, 'terminal')
  place(g, -2, 1, 0, 'solar')
  const valve = place(g, 2, 0, 0, 'valve', 1)
  if (valve.type !== 'valve') throw Error()
  const plan = route(g, 2)
  const order = plan.order!
  valve.flowRate = 0.5
  valve.open = false
  expect(estimatePressure(g, order)?.warning).toBe('接口已关闭')
  valve.open = true
  const preview = estimatePressure(g, order)
  expect(preview?.flow).toBe(150)
  expect(plan.commit(g)).toBe(true)
  const full = prime(g, order.ids, 150)
  expect(full.at(-1)!.pressure).toBeCloseTo(preview!.remaining!, 7)
  expect(preview!.remaining).toBeCloseTo(2.8 - 0.04 * (1 + 2), 7)
  valve.open = false
  expect(prime(g, order.ids, 150).at(-1)!.pressure).toBe(0)
})

test('A8 U 形回折不增加压力，横向段、立管、斜肩不重计', () => {
  const g = pit(4, 4, 0, drySite()),
    plan = route(g, 5, 'pipe', 'bed')
  expect(plan.commit(g)).toBe(true)
  const { ids } = plan.order!
  const length = 6 + 3 * 1.5 + 2 * Math.sqrt(3.25)
  expect(pathMetrics(g.world.space, ids).length).toBeCloseTo(length, 9)
  const still = prime(g, ids, 0)
  expect(still.at(-1)!.pressure).toBeCloseTo(2.8, 8)
  expect(still[4]!.pressure).toBeCloseTo(3.1924, 8)
  const flowing = prime(g, ids, 200)
  expect(flowing.at(-1)!.pressure).toBeCloseTo(2.8 - (0.04 * length) / 1.5, 8)
})

test.each(['water', 'ch3oh'])('A8 无泵闭环，回升侧为 %s，压头不可沿回路重复累加', (up) => {
  const g = pit(4, 4, 0, drySite())
  const u = route(g, 5, 'pipe', 'bed')
  expect(u.commit(g)).toBe(true)
  for (let x = 0; x <= 5; x++) place(g, x, 1, 0, 'pipe')
  const path = u.order!.ids
  const loop = [...path, ...Array.from({ length: 6 }, (_, i) => at(5 - i, 1))]
  const pipes = prime(g, loop, 0)
  for (const [i, b] of pipes.entries()) {
    b.fluids = { [i >= path.length / 2 && i < path.length ? up : 'water']: 80 }
    b.pressure = i ? 0 : 1
    syncLegacyFluidFields(b)
  }
  // A single initial charge, no pump or repeated resetting of the source pressure.
  propagateSpatialPressure(g, [loop[0]!])
  const initial = pipes.map((b) => b.pressure)
  for (let i = 0; i < 60; i++) propagateSpatialPressure(g, [loop[0]!])
  expect(pipes.map((b) => b.pressure)).toEqual(initial)
  expect(initial[0]).toBe(1)
  expect(Math.max(...initial)).toBeCloseTo(1.3924, 7)
  expect(Math.min(...initial)).toBeGreaterThan(0)
  if (up === 'water') {
    for (const [i, id] of loop.entries()) expect(initial[i]).toBeCloseTo(1 - 0.0981 * heightOf(id), 8)
    transferFluids(g, 1 / 30)
    stepPorts(g, 1 / 30)
    expect(pipes.every((b) => b.volL === 80)).toBe(true)
  }
})

test.each(['belt', 'insulated_belt'] as const)('A9 %s 单段速度、陡坡拒绝、正反支撑', (tool) => {
  const g = pit(2, 1, 3, drySite())
  const line = route(g, 3, tool)
  expect(line.commit(g)).toBe(true)
  expect(SLOPE_DEG).toBeCloseTo(33.69006752598, 8)
  expect(stepLength(g.world.space) * BELT_SPEED).toBeCloseTo(2.775, 9)
  const [a, b] = line.order!.ids.map((id) => buildingAt(g.world, id))
  if (!isBelt(a) || !isBelt(b)) throw Error()
  const item = { type: 'iron_ingot' as const, temp: 30, progress: 0, fromDir: 3, moved: false }
  a.item = item
  stepSimulation(g, 1 / 30)
  expect(item.progress).toBeCloseTo(2.775 / Math.sqrt(3.25) / 30, 9)
  let ticks = 1
  while (a.item && ticks < 40) {
    stepSimulation(g, 1 / 30)
    ticks++
  }
  expect(b.item).toBe(item)
  expect(ticks).toBe(20)
  const steep = pit(1, 1, 3, drySite())
  expect(route(steep, 2, tool).reason(steep)).toContain('45°')
  for (const width of [3, 7, 8]) {
    const w = pit(width, 3, 0, drySite())
    const f = route(w, width + 1, tool),
      r = route(w, width + 1, tool, 'auto', true)
    expect(f.order!.posts.size).toBe(width === 3 ? 0 : width === 7 ? 1 : 2)
    expect(f.order!.posts).toEqual(r.order!.posts)
  }
})
test('A9 支撑、电网边界和平面覆盖保留原格数', () => {
  const pitch = stepLength(drySite().world.space)
  expect(
    [REACH, MAX_SPAN, RELAY_RANGE, TERMINAL_LINK_RANGE, TERMINAL_SUPPLY_RADIUS].map((n) => n * pitch),
  ).toEqual([6, 10.5, 12, 9.75, 5.25])
})

test('A10 板热容、导热面积、斜管接触和逐米损失', () => {
  const g = drySite(),
    s = g.world.space
  build(g, shell(at(), 1, 1, 1))
  const side = [...s.panels.values()].find((p) => p.dir === 1)!,
    roof = [...s.panels.values()].find((p) => p.dir === UP)!
  expect(plateCapacity(s.scale, roof) / plateCapacity(s.scale, side)).toBeCloseTo(1.5, 9)
  expect(plateConductance(s.scale, roof) / plateConductance(s.scale, side)).toBeCloseTo(1.5, 9)
  const line = pit(2, 2, 3, drySite()),
    plan = route(line, 3, 'heat_pipe')
  expect(plan.commit(line)).toBe(true)
  const ids = plan.order!.ids
  const body = ids.map((id) => buildingAt(line.world, id))
  const hot = body[0],
    cold = body[1]
  if (hot?.type !== 'heat_pipe' || cold?.type !== 'heat_pipe') throw Error()
  hot.temp = 100
  // All remaining segments are isolated at the first test receiver.
  cold.closedMask = 1 << 1
  const env = getEnvTemp(line, 14, 20)
  const envCap = 120 * getTileThermalCap(line, 14, 20)
  conductInclines(line, 1 / 30)
  const loss = (100 - hot.temp - (cold.temp - 25)) * HEAT_PIPE_CAPACITY
  expect(loss).toBeGreaterThan(0)
  expect((getEnvTemp(line, 14, 20) - env) * envCap).toBeCloseTo(loss, 7)
  const keep = (cold.temp - 25) / (100 - hot.temp)
  expect(keep).toBeCloseTo(0.978 ** (Math.sqrt(3.25) / 1.5), 8)
  expect(retainedHeat(resistanceLength(s, UP, 1))).toBeCloseTo(0.978 ** (1 / 1.5), 8)
  addLiquid(line.world.space, ids[0]!, { water: 1125 }, 25)
  for (const id of ids) expect(wallContacts(line.world, id).reduce((n, c) => n + c.area, 0)).toBeCloseTo(1, 8)
})

test('A11 分流、串联降压以及强化叶轮均不能从泵功产生净电', () => {
  for (const power of [0.1, 0.5, 1]) {
    const pressure = pumpHead(power)
    const head = { map: { water: 1 }, total: 1, kind: 'liquid' as const, temp: 25, pressure }
    let work = 0
    for (const [from, to] of [
      [pressure, pressure / 2],
      [pressure / 2, 0],
    ] as const)
      work += expansion({ ...head, pressure: from }, to, false, -40, METRIC).unitWork * 200 * power
    expect(work * 1.25).toBeLessThan(15 * power)
    const rotor = convertWork(work, work, 1, generators.hydro_turbine, 1.25)
    expect(rotor.generationKW).toBeLessThan(15 * power)
  }
})

test('A8 连续七座桥跨八步，入口与接收端之间按 12 m 收取一次阻力', () => {
  const g = drySite()
  build(g, [{ action: 'dig', cell: at(-1, 0, -1) }])
  addLiquid(g.world.space, at(-1, 0, -1), { water: 1800 }, 25)
  place(g, -1, 0, 0, 'pump', 1)
  place(g, -1, 1, 0, 'terminal')
  place(g, -2, 1, 0, 'solar')
  for (let i = 1; i < 8; i++) place(g, i, 0, 0, 'bridge')
  const plan = route(g, 8)
  plan.setEndLevel(0)
  const order = plan.order!
  expect(order.error).toBeFalsy()
  expect(pathMetrics(g.world.space, order.ids).length).toBe(12)
  const head = estimatePressure(g, order)
  expect(head?.remaining).toBeCloseTo(2.48, 8)
  expect(plan.commit(g)).toBe(true)
  for (const ids of [
    [at(), at(8)],
    [at(8), at()],
  ]) {
    const full = prime(g, ids, 200)
    expect(full[1]!.pressure).toBeCloseTo(head!.remaining!, 8)
    transferFluids(g, 1 / 30)
    expect((80 - full[0]!.volL) * 30).toBeCloseTo(200, 6)
    expect((full[1]!.volL - 80) * 30).toBeCloseTo(200, 6)
  }
})

test('A8 运输桥不提供弯头，连续八座桥不能跨过求解器的最大寻址范围', () => {
  const g = drySite()
  for (let i = 1; i <= 8; i++) place(g, i, 0, 0, 'bridge')
  const straight = route(g, 9)
  straight.setEndLevel(0)
  expect(straight.order!.error).toContain('连续管桥')
  const turn = route(g, 1)
  turn.setEndLevel(0)
  turn.add({ x: 15, y: 20 }, { x: 15, y: 21 })
  expect(turn.order!.error).toContain('转弯')
  expect(buildingAt(g.world, at())).toBeNull()
  expect(buildingAt(g.world, at(1))?.type).toBe('bridge')
})
