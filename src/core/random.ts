import type { GameState } from '@/core/types/game'

export function hashSeed(str: string) {
  let h = 2166136261 >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

// The cursor contains the state immediately before the next draw. Both
// sides of a version boundary use the original Mulberry32 sequence.
export function randomStream(a: number) {
  function draw() {
    let t = (a += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    draw,
    cursor: () => a,
    restore: (value: number) => {
      a = value
    },
  }
}

export function mulberry32(seed: number) {
  return randomStream(seed).draw
}

export function randomSeedString(game: GameState) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let out = 'F-'
  for (let i = 0; i < 5; i++) {
    out += chars[Math.floor(game.random() * chars.length)]
  }
  return out
}
