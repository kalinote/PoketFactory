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

// Presentation only. Measure committed steps against wall time, including
// overruns that the fixed clock had to discard. An occasional expensive
// frame should not make a warning flash on every worker round trip.
export class ProductionPace {
  private since = 0
  private step = 0
  private speed = 0
  private previous = 0
  private duration = 0
  private slow = false
  private display = ''

  reset() {
    this.speed = 0
    this.slow = false
    this.duration = 0
    this.display = ''
  }

  sample(now: number, completed: number, requested: number) {
    if (!requested || this.speed !== requested || completed < this.step || now < this.since) {
      this.reset()
      this.speed = requested
      this.since = now
      this.step = completed
      this.previous = requested
    } else if (now - this.since >= 1500) {
      const duration = now - this.since
      const rate = ((completed - this.step) * FIXED_SIM_DT * 1000) / duration
      const twoSlow = Math.max(rate, this.previous) < requested * 0.8
      const recovered = Math.min(rate, this.previous) >= requested * 0.92
      this.slow = twoSlow || (this.slow && !recovered)
      const actual = (rate * duration + this.previous * this.duration) / (duration + this.duration)
      this.duration = duration
      const value = actual > 0 && actual < 0.05 ? '<0.1' : actual.toFixed(1)
      this.display = this.slow ? value + '×' : ''
      this.previous = rate
      this.since = now
      this.step = completed
    }
    return this.display
  }
}
