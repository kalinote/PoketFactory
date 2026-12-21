import type { GameState, Goal } from '@/core/types/game'

type RateGoal = Extract<Goal, { kind: 'delivery_rate' }>

// Keep the unfinished interval in stageProg alongside completed intervals.
// Both JSON and PF saves already persist this numeric map.
export function countDelivery(game: GameState, goal: RateGoal) {
  const p = game.progress.stageProg
  const key = goal.id + '_count'
  p[key] = Math.min(goal.quota, (p[key] || 0) + 1)
}

export function tickRate(game: GameState, goal: RateGoal, dt: number) {
  const p = game.progress.stageProg
  const { id, seconds, quota, target } = goal
  const count = id + '_count'
  const time = id + '_time'
  if (!p[count] && !p[id]) return false
  p[time] = (p[time] || 0) + dt
  while (p[time] >= seconds - 1e-8) {
    if ((p[count] || 0) < quota) {
      delete p[id]
      delete p[time]
      delete p[count]
      break
    }
    p[id] = (p[id] || 0) + 1
    delete p[count]
    if (p[id] >= target) {
      delete p[time]
      break
    }
    p[time] = Math.max(0, p[time] - seconds)
  }
  return true
}

export function rateText(game: GameState, goal: RateGoal) {
  const p = game.progress.stageProg
  const done = p[goal.id] || 0
  if (done >= goal.target) return `${goal.target}/${goal.target} 段`
  const left = Math.ceil(goal.seconds - (p[goal.id + '_time'] || 0))
  return `${done}/${goal.target} 段 · ${p[goal.id + '_count'] || 0}/${goal.quota} 件 · ${left}s`
}
