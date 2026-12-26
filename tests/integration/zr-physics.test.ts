import { test, expect } from 'vitest'
import { isPipe } from '@/buildings/guards'
import { FLUIDS } from '@/data/fluids'
import { HEAT_TO_KW } from '@/data/balance'
import { updatePressure } from '@/simulation/fluid/pressure'
import { transferFluids } from '@/simulation/fluid/flow'
import { lineLoss, pumpHead } from '@/simulation/fluid/head'
import { propagateSpatialPressure } from '@/simulation/fluid/pressure'
import { liquidHead } from '@/simulation/fluid/liquids'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { spatialBalance } from '@/simulation/fluid/balance'
import { solidStock } from '@/simulation/fluid/solids'
import { injectLiquid } from '@/simulation/space/liquid'
import { addLiquid } from '@/simulation/space/matter'
import { stepPorts } from '@/simulation/space/ports'
import { exchangeLine, wallContacts, wallReading, lineCapacity } from '@/simulation/thermal/immersion'
import { buildingAt, heightOf, siteOf } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { at, place } from './z-helpers'
import { checkpoint } from './experiment'
import { layout } from '@/world/space/layout'
import { segmentLength } from '@/data/scale'
import { cutJoints, joint, join } from '@/world/space/lines'
import { unsupported } from '@/world/space/support'
import { pit, route } from './zr-helpers'

function charged(g: ReturnType<typeof pit>, ids: number[], key = 'water', flow = 0) {
  const cells = ids.map((id) => {
    const b = buildingAt(g.world, id)
    if (!isPipe(b)) throw Error('missing pipe')
    b.fluids = { [key]: 80 }
    b.pressure = 0
    b.lastFlowLS = flow
    syncLegacyFluidFields(b)
    return b
  })
  cells[0]!.pressure = pumpHead(1)
  propagateSpatialPressure(g, [ids[0]!])
  return cells
}
test.each(['water', 'ch3oh', 'molten_copper'])(
  'ZR-6 %s 3 层静压随密度变化，上下行和已充满斜段的平衡',
  (key) => {
    const g = pit(7, 4, 3)
    const r = route(g, 8)
    expect(r.commit(g)).toBe(true)
    const ids = r.order!.ids
    const cells = charged(g, ids, key)
    const unit = 0.0981 * FLUIDS[key]!.density
    expect(liquidHead({ [key]: 1 })).toBeCloseTo(unit, 9)
    for (const [i, id] of ids.entries()) expect(cells[i]!.pressure).toBeCloseTo(2.8 - heightOf(id) * unit, 8)
    if (key === 'water') expect(cells[8]!.pressure).toBeCloseTo(2.5057, 4)
    stepPorts(g, 1 / 30)
    for (const b of cells) expect(b.volL).toBeCloseTo(80)
    const reverse = charged(g, [...ids].reverse(), key)
    expect(reverse.at(-1)!.pressure).toBeCloseTo(2.8 + 3 * unit, 8)
  },
)
test('ZR-6 U 形回升静压相抵，沿程损失按真实长度，闭环无自增压，断开和空管不传递', () => {
  const g = pit(4, 4)
  const r = route(g, 5, 'pipe', 'bed')
  expect(r.commit(g)).toBe(true)
  const ids = r.order!.ids
  const fill = charged(g, ids)
  expect(fill[4]!.pressure).toBeCloseTo(2.8 + 0.3924, 4)
  expect(fill.at(-1)!.pressure).toBeCloseTo(2.8)
  const flowing = charged(g, ids, 'water', 4)
  const loss = lineLoss(4, FLUIDS.water!.viscosity, 9 + 2 * Math.SQRT2)
  expect(flowing.at(-1)!.pressure).toBeCloseTo(2.8 - loss, 7)
  expect(flowing.at(-1)!.pressure).toBeLessThan(2.8)
  flowing[4]!.closedMask = 2
  for (const b of flowing) b.pressure = 0
  flowing[0]!.pressure = 2.8
  propagateSpatialPressure(g, [ids[0]!])
  expect(flowing.at(-1)!.pressure).toBe(0)
  flowing[4]!.closedMask = 0
  flowing[4]!.fluids = {}
  for (const b of flowing) b.pressure = 0
  flowing[0]!.pressure = 2.8
  propagateSpatialPressure(g, [ids[0]!])
  expect(flowing.at(-1)!.pressure).toBe(0)
  for (let i = 0; i <= 5; i++) place(g, i, 1, 0, 'pipe')
  const loop = ids.concat(Array.from({ length: 6 }, (_, i) => at(5 - i, 1)))
  const full = charged(g, loop)
  for (let i = 0; i < 20; i++) propagateSpatialPressure(g, [ids[0]!])
  for (const [i, b] of full.entries()) expect(b.pressure).toBeCloseTo(2.8 - 0.0981 * heightOf(loop[i]!), 6)
  transferFluids(g, 0.1)
  stepPorts(g, 0.1)
  expect(full.every((b) => b.volL === 80)).toBe(true)
})
test('ZR-6 未充液不能越顶倒吸，低点高压受耐压限制', () => {
  const g = pit(2, 1, 3),
    r = route(g, 3)
  expect(r.commit(g)).toBe(true)
  const ids = r.order!.ids
  const base = buildingAt(g.world, ids[0]!)
  if (!isPipe(base)) throw Error()
  base.fluids = { water: 1 }
  base.pressure = 0.02
  stepPorts(g, 0.1)
  expect(base.flowWarning).toContain('最高点缺压')
  expect(base.fluids.water).toBe(1)
  const cells = charged(g, [...ids].reverse(), 'molten_copper')
  cells[0]!.pressure = 9.8
  propagateSpatialPressure(g, [ids.at(-1)!])
  expect(cells[1]!.pressure).toBe(10)
  expect(cells[1]!.flowWarning).toContain('耐压')
})
function bath(type: 'pipe' | 'hp_pipe' | 'insulated_pipe' | 'heat_pipe', temp: number, liters: number) {
  const g = pit(3, 1)
  const r = route(g, 4, type, 'bed')
  expect(r.commit(g)).toBe(true)
  const id = at(2, 0, -1)
  const body = buildingAt(g.world, id)
  if (body?.type !== 'heat_pipe' && !isPipe(body)) throw Error()
  if (isPipe(body)) {
    body.fluids = { water: 40 }
    syncLegacyFluidFields(body)
  }
  body.temp = temp
  const view = atLevel(g, -1)
  if (liters) injectLiquid(g, id, { water: liters }, 25, 10)
  const energy = () => spatialBalance(g, [id]).heat + lineCapacity(body) * body.temp
  const exchange = (dt = 0.25) => exchangeLine(view, 16, 20, body, dt)
  return { g, body, id, view, energy, exchange }
}
test.each(['pipe', 'hp_pipe', 'insulated_pipe', 'heat_pipe'] as const)(
  'ZR-6 %s 液体与管道双向换热、无物质串流、满浸时不重复向空气放热',
  (t) => {
    for (const start of [5, 90]) {
      const { g, body, id, energy, view, exchange } = bath(t, start, 700)
      const layer = g.world.space.liquids.get(id)!.layers[0]!
      const before = energy(),
        dry = view.world.envTempGrid[20]![16]!
      exchange()
      expect(wallReading(g.world, id).wet).toBe(1)
      expect(energy()).toBeCloseTo(before, 5)
      expect((body.temp - start) * (25 - start)).toBeGreaterThan(0)
      expect((layer.temp - 25) * (start - 25)).toBeGreaterThan(0)
      expect((body.temp - layer.temp) * (start - 25)).toBeGreaterThanOrEqual(0)
      expect(view.world.envTempGrid[20]![16]).toBe(dry)
      expect(body.wallKW).toBeCloseTo(((body.temp - start) * lineCapacity(body) * HEAT_TO_KW) / 0.25)
      expect(layer.liters).toBe(700)
      if (isPipe(body)) expect(body.fluids).toEqual({ water: 40 })
      exchange(1e4)
      expect(body.temp).toBeCloseTo(layer.temp)
    }
  },
)
test('ZR-6 同温差下架空、贴底和隔热的区别可测，液层、沉积和空气面积守恒', () => {
  const wet = bath('pipe', 85, 800),
    insulated = bath('insulated_pipe', 85, 800),
    dry = bath('pipe', 85, 0)
  for (const b of [wet, insulated, dry]) b.exchange(1)
  expect(wet.body.temp).toBeLessThan(dry.body.temp)
  expect(dry.body.temp).toBeLessThan(insulated.body.temp)
  const { g, body, id, energy, exchange } = bath('pipe', 80, 0),
    s = g.world.space
  addLiquid(s, id, { water: 50 }, 25)
  addLiquid(s, id, { molten_copper: 40 }, 50)
  const bed = solidStock({ water: 10 }, -5)
  s.deposits.set(id, bed)
  const parts = wallContacts(g.world, id),
    read = wallReading(g.world, id, parts)
  expect(parts.reduce((sum, p) => sum + p.area, 0)).toBeCloseTo(1, 10)
  expect(read.wet).toBeCloseTo(90 / 250)
  expect(read.buried).toBeCloseTo(bed.liters / 250)
  expect(read.media.sort()).toEqual(['molten_copper', 'water'])
  const before = energy()
  exchange()
  expect(body.temp).toBeLessThan(80)
  expect(energy()).toBeCloseTo(before, 5)
  expect(bed.temp).toBeGreaterThan(-5)
})
test('ZR-6 斜段、立管分摊接触面积，深坑里的水不接触高处平管', () => {
  const g = pit(4, 3)
  const r = route(g, 5, 'pipe', 'bed')
  expect(r.commit(g)).toBe(true)
  for (const z of [-1, -2, -3]) addLiquid(g.world.space, at(1, 0, z), { water: 1000 }, 25)
  const a = wallContacts(g.world, at())
  expect(a.some((p) => p.id === at(1, 0, -1) && p.body)).toBe(true)
  for (const id of r.order!.ids) {
    const parts = wallContacts(g.world, id)
    expect(
      parts.reduce((n, p) => n + p.area, 0),
      JSON.stringify(siteOf(id)),
    ).toBeCloseTo(1, 10)
  }
  const fly = pit(2, 2)
  addLiquid(fly.world.space, at(1, 0, -2), { water: 1000 }, 25)
  expect(route(fly, 3).commit(fly)).toBe(true)
  expect(wallReading(fly.world, at(1)).wet).toBe(0)
})

test('ZR-7 空管在液底仅以管壁热容换热，封闭管壁不吸入外液', () => {
  const g = pit(2, 1)
  const id = at(1, 0, -1)
  const line = place(g, 1, 0, -1, 'pipe')
  if (!isPipe(line)) throw Error()
  line.temp = 80
  injectLiquid(g, id, { water: 500 }, 20, 10)
  const water = g.world.space.liquids.get(id)!.layers[0]!
  const balance = () => lineCapacity(line) * line.temp + water.temp * water.capacity
  const before = balance()
  updatePressure(atLevel(g, -1), 0.25)
  expect(line.temp).toBeLessThan(80)
  expect(water.temp).toBeGreaterThan(20)
  expect(line.fluids).toEqual({})
  expect(balance()).toBeCloseTo(before, 6)
})

test('ZR-6 单格深槽双侧贴壁，必须过底，折返不短接，拆中段断两路', async () => {
  const g = pit(1, 5)
  const plan = route(g, 2, 'pipe', 'bed')
  expect(plan.reason(g)).toBe('')
  const ids = plan.order!.ids
  expect(ids.map(heightOf)).toEqual([0, -1, -2, -3, -4, -5, 0])
  expect(route(g, 2, 'pipe', 'bed', true).order!.ids.reverse()).toEqual(ids)
  expect(plan.commit(g)).toBe(true)
  const middle = ids[3]!,
    low = ids[5]!,
    last = ids.at(-1)!
  for (const copy of [g, ...(await checkpoint(g))]) {
    const s = copy.world.space
    expect(joint(s, low, 1)).toBe(last)
    expect(joint(s, last, 3)).toBe(low)
    expect(unsupported(copy.world)).toBeNull()
    const hollow = layout(copy, new Map([[middle, null]]))
    expect(joint(hollow.world.space, low, 1)).toBeUndefined()
    expect(joint(hollow.world.space, last, 3)).toBeUndefined()
    // A forged long edge cannot span the missing shaft section.
    expect(join(hollow.world.space, low, last)).toBe(true)
    expect(unsupported(hollow.world)).not.toBeNull()
  }
  const length = 4 + Math.SQRT2
  expect(segmentLength(g.world.space, 1, 5)).toBeCloseTo(length, 9)
  const full = charged(g, ids)
  expect(full[5]!.pressure).toBeCloseTo(2.8 + 5 * 0.0981, 8)
  expect(full[6]!.pressure).toBeCloseTo(2.8, 8)
  stepPorts(g, 1 / 30)
  for (const b of full) expect(b.volL).toBeCloseTo(80)
  for (const seq of [ids, [...ids].reverse()]) {
    const cells = charged(g, seq, 'water', 4)
    expect(cells.at(-1)!.pressure).toBeCloseTo(2.8 - lineLoss(4, FLUIDS.water!.viscosity, 2 * length), 7)
  }
  const pipes = charged(g, ids)
  pipes[5]!.closedMask = 2
  for (const b of pipes) b.pressure = 0
  pipes[0]!.pressure = 2.8
  propagateSpatialPressure(g, [ids[0]!])
  expect(pipes[6]!.pressure).toBe(0)
  // Both halves of the long return see the water in the middle of the
  // shaft. Neither end may double count that wall as exposed to air.
  injectLiquid(g, middle, { water: 1000 }, 12, 10)
  for (const id of [low, last]) {
    const parts = wallContacts(g.world, id)
    expect(parts.reduce((v, p) => v + p.area, 0)).toBeCloseTo(1, 10)
    expect(parts.some((p) => p.body && p.id === middle)).toBe(true)
    expect(wallReading(g.world, id).wet).toBeGreaterThan(0)
  }
  cutJoints(g.world.space, middle)
  expect(joint(g.world.space, low, 1)).toBeUndefined()
})

test('ZR-6 禁止传送带或没有管身的跨层捷径', () => {
  for (const t of ['belt', 'insulated_belt', 'pipe', 'heat_pipe'] as const) {
    const g = pit(1, 3)
    place(g, 1, 0, -3, t)
    place(g, 2, 0, 0, t)
    expect(join(g.world.space, at(1, 0, -3), at(2))).toBe(true)
    expect(unsupported(g.world)).not.toBeNull()
  }
})
