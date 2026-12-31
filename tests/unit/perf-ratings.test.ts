import { expect, test } from 'vitest'
import { applyByFrame, assess, change, field, limitFor, median } from '../../scripts/perf/ratings'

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

test('每帧累加所有应用时间，区分空帧、耗时为零的应用和时钟命令', () => {
  const samples = [
    { count: 1, apply: 3 },
    { count: 0, apply: 20 },
    { count: 2, apply: 4 },
    { count: 1, apply: 0 },
  ]
  expect(applyByFrame(samples, [0, 3, 3, 4])).toEqual({ all: [0, 7, 0, 0], active: [7, 0] })
  expect(() => applyByFrame(samples, [1, 0])).toThrow('boundary')
  expect(() => applyByFrame(samples, [1, 2, 3])).toThrow('incomplete')
  expect(() => applyByFrame(samples, [5])).toThrow('boundary')
})

test('帧率和时间推进为下限，压力负载、冻结绘制、分配采样不套用普通目标', () => {
  const base = { speed: 1 }
  expect(assess(samples(58, 59, 59, 60, 57), 58, true).verdict).toBe('通过')
  expect(assess(samples(58, 59, 59, 57, 57), 58, true).verdict).toBe('未达标')
  expect(limitFor('fps', 'starter', 'desktop', base)).toBe(58)
  expect(limitFor('frames.p95', 'starter', 'desktop', base)).toBe(2000 / 60)
  expect(limitFor('rate', 'hyd-bank', 'phone', base)).toBe(0.98)
  expect(limitFor('rate', 'hyd-bank', 'desktop', { speed: 2 })).toBeUndefined()
  expect(limitFor('rate', 'starter', 'desktop', { speed: 2 })).toBe(0.99)
  expect(limitFor('fps', 'proc-eight', 'phone', { speed: 1, frozen: true })).toBeUndefined()
  expect(limitFor('frameApply.p95', 'starter', 'phone', base)).toBe(4)
  expect(
    limitFor('gc.p95', 'proc-eight', 'node', { ...base, trial: 'allocation', allocationSampling: true }),
  ).toBeUndefined()
  expect(limitFor('gc.p95', 'proc-eight', 'node', { ...base, trial: 'memory' })).toBe(-20)
  expect(limitFor('step.p95', 'hyd-bank', 'node', { ...base, trial: 'throughput' })).toBe(-30)
  expect(limitFor('step.p95', 'hyd-bank', 'node', { ...base, trial: 'regression' })).toBeUndefined()
})
