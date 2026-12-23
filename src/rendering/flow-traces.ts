import type { GameState } from '@/core/types/game'
import { AREA } from '@/data/atmosphere'
import { COLS, ROWS } from '@/data/balance'
import { linkOpenness } from '@/simulation/environment/transport'

export interface Trace {
  x: number
  y: number
  tailX: number
  tailY: number
  life: number
}

// Each visible cell seeds at most one short-lived tracer. Stagger their positions
// and lifetimes independently of the simulation RNG and of camera movement.
export function startTrace(id: number, generation: number): Trace {
  const seed = id + AREA * generation
  const x = (id % COLS) + 0.1 + 0.8 * ((seed * 0.754877666) % 1)
  const y = Math.floor(id / COLS) + 0.1 + 0.8 * ((seed * 0.569840296) % 1)
  return { x, y, tailX: x, tailY: y, life: 0.65 + 1.25 * ((seed * 0.414213562) % 1) }
}

// Follow the last measured horizontal net flow, in world coordinates. Compress
// the display speed so both a weak draft and a high-volume jet remain legible.
export function advanceTrace(g: GameState, t: Trace, speeds: Float64Array, offset: number, dt: number) {
  const x = Math.floor(t.x),
    y = Math.floor(t.y)
  const id = y * COLS + x
  const speed = speeds[id] ?? 0
  const f = g.world.atmosphere.flows.get(id + offset)
  if (!f || (!f.dx && !f.dy) || speed < 0.1 || t.life <= dt) return false
  const step = (dt * 3.6) / ((1 + Math.sqrt(420 / speed)) * Math.hypot(f.dx, f.dy))
  const nx = t.x + f.dx * step,
    ny = t.y + f.dy * step
  if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) return false
  const next = Math.floor(ny) * COLS + Math.floor(nx)
  if (next !== id) {
    // A cell-average vector may point at a wall. Never cut through a corner.
    if (Math.floor(nx) !== x && Math.floor(ny) !== y) return false
    if (!linkOpenness(g, id + offset, next + offset) || (speeds[next] ?? 0) < 0.1) return false
  }
  // Clear the old wake as soon as a fan reverses direction.
  if ((t.x - t.tailX) * f.dx + (t.y - t.tailY) * f.dy < 0) {
    t.tailX = t.x
    t.tailY = t.y
  }
  const follow = 1 - Math.exp(-dt / 0.19)
  t.tailX += (t.x - t.tailX) * follow
  t.tailY += (t.y - t.tailY) * follow
  t.x = nx
  t.y = ny
  t.life -= dt
  return true
}
