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
