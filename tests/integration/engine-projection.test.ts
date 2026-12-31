import { expect, test } from 'vitest'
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
])(
  '显示副本、存档和恢复步骤无损 · %s',
  (name) => {
    const { g } = fixture(name)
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
  },
  90000,
)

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
