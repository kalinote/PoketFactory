import { expect, test } from 'vitest'
import { identical } from '../../scripts/perf/compare'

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
