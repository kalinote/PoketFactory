import type { Direction } from './types/building'

export const DIRECTIONS = [0, 1, 2, 3] as const

export function isDirection(value: unknown): value is Direction {
  return value === 0 || value === 1 || value === 2 || value === 3
}

export function direction(value: number): Direction {
  if (!isDirection(value)) throw new RangeError(`无效的建筑朝向 ${value}`)
  return value
}

export function rotate(dir: number, quarterTurns = 1) {
  return direction((dir + quarterTurns) & 3)
}
