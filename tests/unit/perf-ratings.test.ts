import { expect, test } from 'vitest'
import { assess, change, field, median } from '../../scripts/perf/ratings'

const samples = (...values: number[]) => new Map(values.map((v, i) => [i, v]))

test('先做同轮配对，不能把两组中位数相除，也不能用快轮淹没慢轮', () => {
  const left = samples(10, 20, 30, 40, 50)
  const right = samples(10, 16, 24, 24, 50)
  const pairs = change(left, new Map([...right].reverse()))
  expect([...pairs.values()]).toEqual([0, -20, -20, -40, 0])
  expect(assess(pairs, -20)).toEqual({ center: -20, passing: 3, verdict: '未达标' })
  pairs.set(4, -21)
  expect(assess(pairs, -20)).toEqual({ center: -20, passing: 4, verdict: '通过' })
  pairs.delete(0)
  expect(assess(pairs, -20).verdict).toBe('缺测')
  expect(median([6, 7, 11, 14])).toBe(9)
})

test('推进率按百分点，零基数和缺失指标不产生虚构值', () => {
  expect(change(samples(0), samples(1)).size).toBe(0)
  expect(change(samples(0.5), samples(0.75), true).get(0)).toBe(25)
  expect(change(samples(1), new Map()).size).toBe(0)
  expect(field({ gc: { p95: 0 } }, 'gc.p95')).toBe(0)
  expect(field({ gc: {} }, 'gc.p95')).toBeUndefined()
  expect(field({}, 'age.p95')).toBeUndefined()
  expect(field({ heap: null }, 'heap')).toBeUndefined()
  expect(assess(new Map(), 5).verdict).toBe('缺测')
})
