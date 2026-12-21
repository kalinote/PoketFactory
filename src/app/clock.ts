import type { RuntimeState } from '@/core/types/game'

export const FIXED_SIM_DT = 1 / 30

/** 时间戳由浏览器提供。限制后台恢复时的追赶步数，暂停时丢弃剩余时间。 */
export function createFrameClock() {
  let previous: number | undefined
  let accumulated = 0

  return (timestamp: number, runtime: Pick<RuntimeState, 'speedMult' | 'paused'>) => {
    const elapsed = Math.min(0.1, Math.max(0, (timestamp - (previous ?? timestamp)) / 1000))
    previous = timestamp
    const limit = 6 * runtime.speedMult
    accumulated = runtime.paused
      ? 0
      : Math.min(accumulated + elapsed * runtime.speedMult, FIXED_SIM_DT * limit)
    let steps = 0
    while (accumulated >= FIXED_SIM_DT && steps < limit) {
      accumulated -= FIXED_SIM_DT
      steps++
    }
    return { steps, visualDt: Math.min(0.05, elapsed) }
  }
}
