import type { WorldState } from '@/core/types/game'
import type { Face } from '@/core/types/space'
import { cellVolume, heightOf, liquidAt } from '@/world/space/geometry'
import type { Column } from '@/world/space/surface'

interface Motion {
  dir: Face
  strength: number
  splash: number
  drop: number
  frame: number
}

// Keep a visual history per visible column. The top parcel can change Z
// every tick near a full layer, even when the surface barely moves.
export class LiquidMotion {
  private columns = new Map<number, Motion>()
  private space?: WorldState['space']
  private level = 0
  private frame = 0
  private dt = 0
  time = 0

  begin(w: WorldState, elapsed: number) {
    if (this.space !== w.space || this.level !== w.level) {
      this.columns.clear()
      this.space = w.space
      this.level = w.level
    }
    for (const [id, state] of this.columns) if (state.frame !== this.frame) this.columns.delete(id)
    this.frame++
    this.dt = Math.min(elapsed, 0.05)
    this.time += this.dt
  }

  sample(w: WorldState, id: number, c: Column) {
    const s = w.space
    const flow = s.currents.get(c.liquid)
    const target = flow ? Math.min(1, flow.rate / (cellVolume(w, c.liquid) * 0.012)) : 0
    const drop = c.drop
    // Ignore skim moving across a nearly full surface. A real gap and
    // appreciable volume are both needed to produce a visible splash.
    const splash =
      drop === undefined
        ? 0
        : Math.min(1, Math.max(0, heightOf(drop) - c.top - 0.015) * 8) *
          Math.min(1, liquidAt(s, drop) / (cellVolume(w, drop) * 0.0015))
    let state = this.columns.get(id)
    if (!state) {
      if (!target && !splash) return
      state = { dir: flow?.dir ?? 0, strength: 0, splash: 0, drop: -1, frame: this.frame }
      this.columns.set(id, state)
    }
    state.frame = this.frame
    if (!this.dt) return state
    // Fade the old direction before turning. Alternating ticks cancel.
    if (flow && state.strength < 0.025) state.dir = flow.dir
    const desired = flow && state.dir !== flow.dir ? -target : target
    state.strength = Math.max(0, state.strength + (desired - state.strength) * (1 - Math.exp(-5 * this.dt)))
    if (drop !== undefined && splash) state.drop = drop
    state.splash += (splash - state.splash) * (1 - Math.exp(-6 * this.dt))
    return state
  }
}

// No visible jump when a travelling highlight returns to its origin.
export function pulseOpacity(phase: number) {
  return Math.min(1, phase * 5, (1 - phase) * 5)
}
