import { beforeAll, describe, expect, test } from 'vitest'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { at } from '../../scripts/z-labs'
import { startStudy, studyReading } from '@/progression/engineering'
import { buildingAt } from '@/world/space/geometry'
import { fixture, step } from '../../scripts/perf/scenarios'
import { identical, state } from '../../scripts/perf/compare'
import { applyDelta, Projector } from '@/app/engine/projection'
import { Reader, Rows, Writer } from '@/app/engine/packet'
import { reactionReadings } from '@/simulation/space/chemistry'
import { mulberry32 } from '@/core/random'
import { serializeGame } from '@/persistence/json/serialize'

function checkProjection(name: string, g: GameState) {
  const view = { ...g, ...structuredClone(state(g)) }
  const projector = new Projector(g)
  let buffer: ArrayBuffer | undefined
  for (let i = 1; i <= 32; i++) {
    step(g, 1 / 30)
    if (i > 3 && i % 6 !== 0 && i !== 32) continue
    const packet = projector.publish(g, buffer)
    const incoming = structuredClone(packet, { transfer: [packet.packet.data.buffer] })
    expect(packet.packet.data.byteLength).toBe(0)
    applyDelta(view, incoming)
    buffer = incoming.packet.data.buffer
    identical(state(g), state(view), i, name)
    identical(reactionReadings(g), reactionReadings(view), i, name + ' / sensor')
  }
  // A failover must restore graph references, not just equal-looking objects.
  g.random = mulberry32(237)
  view.random = mulberry32(237)
  for (let i = 0; i < 8; i++) {
    step(g, 1 / 30)
    step(view, 1 / 30)
    identical(state(g), state(view), 33 + i, name + ' / recovered')
  }
  expect(JSON.stringify(serializeGame(view))).toBe(JSON.stringify(serializeGame(g)))
}

test.each([
  'starter',
  'air',
  'edge',
  'thermal',
  'reaction',
  'cycle',
  'reflux',
  'siphon',
  'proc-control',
  'proc-reflux',
  'proc-reflux-eight',
])('显示副本、存档和恢复步骤无损 · %s', (name) => checkProjection(name, fixture(name).g), 90000)

describe('漫岸洪水 · 显示副本与恢复', () => {
  // This fixture alone requires 5,400 physical steps to build the
  // floodplain. Keep setup separate from the usual projection checks.
  let world: GameState
  beforeAll(() => {
    world = fixture('hyd-bank').g
  }, 300000)
  test('高密度气液和六面动量逐字段一致', () => checkProjection('hyd-bank', world), 90000)
})

test('变化前缀中删除、回插或同键替换不会改变下一步的仲裁顺序', () => {
  const rows = new Rows<{ n: number }>()
  const table = new Map([
    [7, { n: 2 }],
    [4, { n: -0 }],
    [12, { n: 1e-170 }],
  ])
  const copy = new Map<number, { n: number }>()
  for (let i = 0; i < 5; i++) {
    if (i === 1) {
      table.set(7, { n: 3 })
      table.delete(4)
      table.set(4, { n: 2 })
    }
    if (i === 2) table.delete(4)
    if (i === 3) table.clear()
    if (i === 4) table.set(7, { n: -0 })
    const writer = new Writer()
    rows.write(table, writer, (item) => writer.word(item.n))
    const reader = new Reader(writer.finish())
    reader.update(copy, () => ({ n: reader.word() }))
    reader.finish()
    identical(table, copy, i, 'order')
  }
})

test('保持打开的项目跟踪和控制编辑绑定，手动接管写入当前控制器', () => {
  const { g } = fixture('control')
  const p = startStudy(g, 'intake', [at(2)])!
  expect(p).toBeDefined()
  const view = { ...g, ...structuredClone(state(g)) }
  const editor = view.progress.studies![0]!
  const b = buildingAt(view.world, at(-1))!
  if (b.type !== 'valve' || !b.control) throw Error('missing controller')
  const control = b.control
  const project = new Projector(g)
  for (let i = 0; i < 16; i++) {
    step(g, 1 / 30)
    applyDelta(view, structuredClone(project.publish(g)))
    expect(view.progress.studies![0]).toBe(editor)
    expect(studyReading(editor)).toEqual(studyReading(p))
    expect(studyReading(editor)?.status).toBeTruthy()
    expect(b.control).toBe(control)
    identical(state(g), state(view), i, 'live editor')
  }
  control.manual = true
  expect(b.control.manual).toBe(true)
})

test('六面流量保留方向、侧孔高程、稀疏速度、负零与自定义读数顺序', () => {
  const speeds = new Array<number>(5)
  speeds[1] = -0
  speeds[4] = -2.8
  const lips = new Array<number>(3)
  lips[2] = -3
  const base = { dir: 2 as const, rate: 8, faces: [0, -8, 1e-19, 0, 0, 3], speeds }
  const cells = [
    base,
    { incoming: 1e-21, outgoing: 0, outsideIn: 0, outsideOut: -0, rise: 0, dx: 1, dy: 2 },
    { ...base, inlets: 4 },
    { ...base, inlets: 4, lips },
    { inlets: 4, ...base },
    { ...base, inlets: undefined },
    { ...base, sensor: 'probe' },
    { dir: 2 as const, rate: 1 },
  ]
  const out = new Writer()
  for (const row of cells) out.reading(row)
  const data = out.finish()
  expect(data.data[0]).toBe(-4)
  const reader = new Reader(data)
  for (const row of cells) identical(row, reader.reading(), 0, 'reading')
  reader.finish()
})

test('历史曲线只传新增采样点，滚动窗口和重新计算的电网仍绑定同一设备', () => {
  const { g } = fixture('starter')
  const view = { ...g, ...structuredClone(state(g)) }
  const projector = new Projector(g)
  const all = g.world.grid.flat().filter((b) => b !== null)
  // Accelerate the existing sample clock in this unit test only.
  for (let i = 1; i <= 67; i++) {
    g.runtime.telemetryAccum = 1
    step(g, 1 / 30)
    if (i % 3 && i !== 67) continue
    const p = projector.publish(g)
    const floor = p.floors[0]!
    for (const b of floor.machines) expect(b._hist?.length ?? 0).toBeLessThanOrEqual(3)
    applyDelta(view, structuredClone(p))
    identical(state(g), state(view), i, 'chart window')
  }
  expect(all.some((b) => b?._hist?.length === 60)).toBe(true)
  // Power nodes also point at machines with charts. The old graph is not
  // carried along on every delta, but it must be replaced when rebuilt.
  g.world.powerState = { ...g.world.powerState }
  const next = projector.publish(g)
  expect(next.floors[0]!.power).toBeDefined()
  applyDelta(view, structuredClone(next))
  for (const n of view.world.powerState.networks) {
    for (const b of [...n.nodes, ...n.terminals]) expect(b.b).toBe(view.world.grid[b.y]![b.x])
  }
  const last = projector.publish(g)
  expect(last.floors[0]!.power).toBeUndefined()
  for (const b of last.floors[0]!.machines) expect(b._hist?.length ?? 0).toBe(0)
  applyDelta(view, structuredClone(last))
  identical(state(g), state(view), 68, 'chart unmodified')
})

test('同一条气流的流入、流出方向按原始插入顺序还原，反应读数、缺项及非常规顺序走通用路径', () => {
  const base = { incoming: -0, outgoing: 2, outsideIn: 0, outsideOut: 3, rise: -5, dx: 0, dy: 1e-202 }
  const input = { from: 0, strongestIn: -0 }
  const output = { toward: 3, strongestOut: 1.25 }
  const cases = [
    base,
    { ...base, ...output },
    { ...base, ...input },
    { ...base, ...output, ...input },
    { ...base, ...input, ...output },
    { ...base, ...input, reaction: 'test', heat: -9.6 },
    { ...base, toward: 2 },
    { ...base, from: undefined, strongestIn: 0 },
    { ...output, ...base },
  ]
  const writer = new Writer()
  const layouts = []
  for (const row of cases) {
    const offset = writer.position
    writer.reading(row)
    layouts.push(writer.finish().data[offset])
  }
  expect(layouts).toEqual([-7, -8, -9, -10, -11, 11, 8, 9, 9])
  const reader = new Reader(writer.finish())
  for (const row of cases) identical(row, reader.reading(), 0, 'flow')
  reader.finish()
})

test('相邻气体只复用完全一致的键序前缀，组分增减、重排和跨包回收后均逐字段相同', () => {
  const amounts: Amounts[] = [
    { a: 1e-181, b: -0, c: 2.4 },
    { a: 3, b: 5, c: 0 },
    { a: 9, b: 0 },
    { b: 1, a: 2 },
    { b: 3, c: 0 },
    { b: 4, c: 1, d: 7, e: 8 },
    {},
    { x: 1 },
  ]
  let buffer: ArrayBuffer | undefined
  for (let round = 0; round < 3; round++) {
    const writer = new Writer(buffer)
    const parcels = amounts.map((fractions, n) =>
      n % 2
        ? { fractions: { ...fractions }, excess: 4 }
        : { amountSL: n, fractions: { ...fractions }, tempC: -0 },
    )
    const fields = []
    for (const p of parcels) {
      const start = writer.position
      writer.gas(p)
      fields.push(writer.position - start)
    }
    expect(fields).toEqual([9, 6, 5, 7, 7, 11, 3, 5])
    const packet = writer.finish()
    const received = structuredClone(packet, { transfer: [packet.data.buffer] })
    buffer = received.data.buffer
    const r = new Reader(received)
    for (const p of parcels) identical(p, r.gas(), round, 'parcel')
    r.finish()
  }
})
