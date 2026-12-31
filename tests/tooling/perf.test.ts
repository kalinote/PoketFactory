import { expect, test } from 'vitest'
import { identical, state } from '../../scripts/perf/compare'
import { WakeLog } from '../../scripts/perf/wake'
import { elements, ReactionLog } from '../../scripts/perf/reactions'
import { decode, encode } from '../../scripts/perf/portable'
import { accounts, residual, fixture, auditCommand, step as simulate } from '../../scripts/perf/scenarios'
import { at } from '../../scripts/z-labs'
import { setAirStock } from '@/simulation/environment/air'
import type { GameState } from '@/core/types/game'

test.each([
  ['outflow', { gasOut: 0.13 }, { gasOut: 0 }, 'gasOut'],
  ['trace', { stock: { ar: Number.MIN_VALUE } }, { stock: { ar: 0 } }, 'stock.ar'],
  ['latent', { heat: 26 }, { heat: 52 }, 'heat'],
  ['interlock', { valves: [{ trip: true }] }, { valves: [{ trip: false }] }, 'valves.0.trip'],
] as const)('replay reports the first affected step and raw field (%s)', (phase, correct, wrong, field) => {
  expect(() => {
    for (let i = 1; i < 80; i++) identical(correct, i === 32 ? wrong : structuredClone(correct), i, phase)
  }).toThrow('step 32 / ' + phase + ' / ' + field)
})

test('strict replay retains order, zeros, sparse slots and finite inventories', () => {
  const check = (a: unknown, b: unknown) => () => identical(a, b, 0, 'init')
  expect(
    check(
      new Map([
        [1, 3],
        [2, 4],
      ]),
      new Map([
        [2, 4],
        [1, 3],
      ]),
    ),
  ).toThrow()
  expect(check([0], [-0])).toThrow()
  expect(check([undefined], new Array(1))).toThrow()
  expect(check({ m: NaN }, { m: NaN })).toThrow()
  expect(check(Infinity, Infinity)).toThrow()
  expect(check({ kinetics: { residence: Infinity } }, { kinetics: { residence: Infinity } })).not.toThrow()
})

test('完整工厂副本注入漏排、痕量丢失、重复加热、联锁延迟，报告首个出错步和字段', () => {
  const { g } = fixture('control')
  const id = at(1)
  setAirStock(g, id, { ar: 1e-21, n2: 125 }, 25)
  const faults = [
    [
      'outflow',
      'ledger.gasOut',
      (w: GameState) => {
        w.world.space.ledger.gasOut -= 0.01
      },
    ],
    [
      'trace',
      'fractions.ar',
      (w: GameState) => {
        w.world.media.get(id)!.fractions.ar = 0
      },
    ],
    [
      'latent',
      'ledger.latent',
      (w: GameState) => {
        w.world.space.ledger.latent += 0.03
      },
    ],
    [
      'trip',
      'nodes.1.seconds',
      (w: GameState) => {
        w.world.space.nodes![1]!.seconds = 5 + 1 / 30
      },
    ],
  ] as const
  for (const [stage, field, mutate] of faults) {
    expect(() => {
      for (let n = 1; n <= 3; n++) {
        const copy = { ...g, ...structuredClone(state(g)) }
        if (n === 3) mutate(copy)
        identical(state(g), state(copy), n, stage)
      }
    }).toThrow(new RegExp('step 3 / ' + stage + ' / .*' + field))
  }
})
test('可携带的输入副本保留同一张地图的别名、显式空值和负零', () => {
  const { g } = fixture('edge')
  const wind = new Array<number | undefined>(1)
  wind.push(-0, undefined)
  const checkpoint = { state: state(g), wind, same: g.world.space }
  const result = decode(JSON.parse(JSON.stringify(encode(checkpoint)))) as typeof checkpoint
  expect(result.same).toBe(result.state.world.space)
  identical(checkpoint, result, 0, 'portable')
  const initial = accounts(g)
  const original = structuredClone(state(g))
  expect(initial.domains).toHaveLength(2)
  identical(original, state(g), 0, 'non-mutating observer')
  const current = accounts(g)
  expect(residual(initial, current).heat).toBe(0)
  expect(Object.values(residual(initial, current).moles).every((v) => v === 0)).toBe(true)
})

test('脚本指定的入料、升温和拆板与空间库存分别记账，遗漏投料仍能检出', () => {
  const { g, commands } = fixture('wake')
  let completed = 0
  for (const { action, step } of commands) {
    // Run the real lead-in so the sealed chamber has explicit gas
    // inventory by the time the test adds its first charge.
    while (completed < step - 1) {
      simulate(g, 1 / 30)
      completed++
    }
    const before = accounts(g)
    const dose = auditCommand(g, action)
    const delta = residual(before, accounts(g))
    expect(Math.abs(delta.heat - dose.heat), action.op).toBeLessThan(1e-6)
    for (const k of new Set([...Object.keys(delta.moles), ...Object.keys(dose.moles)])) {
      expect(Math.abs((delta.moles[k] ?? 0) - (dose.moles[k] ?? 0))).toBeLessThan(1e-9)
    }
    if (action.op === 'add') {
      expect(Object.values(dose.moles).some((v) => v > 0)).toBe(true)
      expect(delta.heat).toBeGreaterThan(0)
    }
    if (action.op === 'heat') expect(dose.heat).toBeGreaterThan(0)
    if (action.op === 'breach') expect(dose.heat).toBeLessThan(0)
  }
})
test('存读量化单列，不能作为玩家输入从物料和热量残差扣去', () => {
  const { g } = fixture('reload')
  const record = auditCommand(g, { op: 'reload' })
  expect(record.heat).toBe(0)
  expect(record.moles).toEqual({})
  expect(record.reload?.spatial).toBeDefined()
  expect(record.reload?.before.pieces).toBeDefined()
})

test('分区观测分开核对请求、唯一面和未变化的重复访问', () => {
  const log = new WakeLog()
  const { g } = fixture('wake')
  const s = g.world.space
  const ids = Array.from(s.liquids.keys())
  const flow = { dir: 1, from: 1, to: 2, amount: Number.MIN_VALUE }
  expect(ids.length).toBeGreaterThan(0)
  log.begin(1, [])
  log.repeated(s, ids, () => 7)
  log.face(1)
  log.propose('a', [flow])
  log.propose('b', [flow])
  log.end()
  log.begin(2, [])
  log.repeated(s, ids, () => 7)
  log.face(1)
  expect(() => log.face(1)).toThrow('duplicate lateral face 1')
  log.propose('a', [flow])
  expect(() => log.end()).toThrow('step 2 / scheduled liquid transfers')
  expect(log.counts).toMatchObject({
    checkedSteps: 1,
    missed: 1,
    faces: 2,
    duplicates: 1,
    unchangedRegions: 1,
    revisitedCells: ids.length,
  })
})

test('反应账单独核对各格，扣去仪表增量，不重复扣存档已有的进度和基准焓', () => {
  const log = new ReactionLog()
  const defs = { a: { formula: 'X₂' }, b: { formula: 'X' } }
  const row = { cell: 1, rule: 'split', extent: 1, nu: { a: -1, b: 2 }, heat: -3, reference: 2 }
  log.begin()
  for (const side of ['a', 'b'] as const) {
    log.record(side, row, defs)
    log.record(side, { ...row, cell: 2 }, defs)
  }
  log.end(1)
  const actual = log.read(
    { moles: { a: -1, b: 2 }, heat: 1 },
    { generated: { a: -3, b: 6 }, reactionHeat: -9 },
    { generated: { a: -4, b: 8 }, reactionHeat: -12 },
  )
  expect(actual).toMatchObject({
    generated: { a: -2, b: 4 },
    heat: -6,
    reference: 4,
    chemistryElements: { result: { X: 0 }, unknown: [] },
    residual: { moles: { a: 0, b: 0 }, heat: 4, afterReference: 0 },
  })
  log.begin()
  log.record('a', row, defs)
  log.record('b', { ...row, cell: 2 }, defs)
  expect(() => log.end(2)).toThrow('step 2 / all-cell reaction progress')
  expect(elements({ m: 1, t: 2, u: 1 }, { m: { formula: 'X₂XY10' }, t: { formula: 'X/Y' } })).toEqual({
    result: { X: 3, Y: 10 },
    unknown: ['t', 'u'],
  })
})
