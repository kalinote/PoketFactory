import { describe, expect, it } from 'vitest'
import { createFrameClock, FIXED_SIM_DT } from '@/app/clock'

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
