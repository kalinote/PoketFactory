import { describe, expect, it } from 'vitest'
import { createFrameClock, FIXED_SIM_DT, ProductionPace } from '@/app/clock'

const normal = { paused: false, speedMult: 1 } as const
describe('固定步长与动画时钟', () => {
  it.each([1, 2] as const)('%ix 每秒执行 30 × 倍速步，不依赖渲染帧率', (speedMult) => {
    expect(FIXED_SIM_DT).toBe(1 / 30)
    for (const ms of [10, 20, 25, 40, 50, 100]) {
      const advance = createFrameClock()
      let total = 0
      for (let now = 0; now <= 1000; now += ms) total += advance(now, { ...normal, speedMult }).steps
      expect(total).toBe(30 * speedMult)
    }
  })
  it('暂停时重置模拟积累，画面继续刷新，后台恢复限制追赶时长', () => {
    const advance = createFrameClock()
    expect(advance(0, normal).steps).toBe(0)
    expect(advance(30, normal).steps).toBe(0)
    expect(advance(5000, { ...normal, paused: true })).toEqual({ steps: 0, visualDt: 0.05 })
    expect(advance(5020, normal).steps).toBe(0)
    expect(advance(5100, normal).steps).toBe(3)
    expect(advance(60000, normal)).toEqual({ steps: 3, visualDt: 0.05 })
  })
})

describe('实际倍速只读已确认步号', () => {
  it('持续落后才显示，偶尔慢一帧或恢复一帧不会反复闪烁', () => {
    const pace = new ProductionPace()
    expect(pace.sample(0, 0, 1)).toBe('')
    expect(pace.sample(2000, 12, 1)).toBe('')
    expect(pace.sample(4000, 72, 1)).toBe('')
    expect(pace.sample(6000, 102, 1)).toBe('')
    expect(pace.sample(8000, 132, 1)).toBe('0.5×')
    expect(pace.sample(10000, 192, 1)).toBe('0.8×')
    expect(pace.sample(12000, 252, 1)).toBe('')
  })
  it('不等长的窗口按墙钟时间加权', () => {
    const p = new ProductionPace()
    p.sample(0, 0, 1)
    p.sample(2000, 30, 1)
    expect(p.sample(6000, 42, 1)).toBe('0.2×')
  })
  it('能推进的极低倍速仍区别于完全停止', () => {
    const pace = new ProductionPace()
    pace.sample(0, 0, 1)
    pace.sample(2000, 1, 1)
    expect(pace.sample(4000, 2, 1)).toBe('<0.1×')
  })
  it('换厂、改倍速、暂停和前后台切换不继承旧窗口的欠步', () => {
    const p = new ProductionPace()
    p.sample(0, 0, 2)
    p.sample(2000, 60, 2)
    expect(p.sample(4000, 120, 2)).toBe('1.0×')
    expect(p.sample(4100, 120, 1)).toBe('')
    p.sample(6200, 120, 1)
    expect(p.sample(8200, 120, 1)).toBe('0.0×')
    expect(p.sample(8300, 0, 1)).toBe('')
    p.sample(9900, 10, 1)
    expect(p.sample(11600, 20, 1)).toBe('0.2×')
    expect(p.sample(11601, 20, 0)).toBe('')
    p.reset()
    expect(p.sample(300000, 21, 1)).toBe('')
  })
})
