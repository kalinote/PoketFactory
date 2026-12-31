import { expect, test } from 'vitest'
import { identical, state } from '../../scripts/perf/compare'
import { decode, encode } from '../../scripts/perf/portable'
import { accounts, residual, fixture } from '../../scripts/perf/scenarios'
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
