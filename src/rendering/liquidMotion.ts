import type { WorldState } from '@/core/types/game'
import type { Face } from '@/core/types/space'
import { DIRECTIONS } from '@/core/directions'
import {
  adjacent,
  buildingAt,
  cellVolume,
  DOWN,
  heightOf,
  liquidAt,
  opposite,
  panelAt,
} from '@/world/space/geometry'
import type { Column } from '@/world/space/surface'

interface Motion {
  dir: Face
  strength: number
  splash: number
  drop: number
  frame: number
  inlets: number
  reach: number
  wet: boolean
}

// Free flow may be weaker than the outgoing current. Direct discharge
// also reaches the floor from an outlet several storeys above it.
function entryFaces(w: WorldState, id: number, c: Column) {
  const s = w.space
  let faces = s.currents.get(c.liquid)?.inlets ?? 0
  for (let at = id; at >= 0; at = adjacent(s, at, DOWN)) {
    for (const side of DIRECTIONS) {
      const device = buildingAt(w, adjacent(s, at, side))
      if (
        device?.type === 'steam_trap' &&
        device.draining &&
        device.dir === opposite[side] &&
        !panelAt(s, at, side)
      )
        faces |= 1 << side
    }
    if (at === c.liquid || panelAt(s, at, DOWN)) break
  }
  return faces
}

const filmDepth = 0.004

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
    const wet = c.liquid >= 0
    if (!state) {
      if (!target && !splash && (!wet || c.depth >= filmDepth)) return
      state = {
        dir: flow?.dir ?? 0,
        strength: 0,
        splash: 0,
        drop: -1,
        frame: this.frame,
        inlets: 0,
        reach: 1,
        wet: false,
      }
      this.columns.set(id, state)
    }
    state.frame = this.frame
    if (wet && !state.wet) {
      state.inlets = c.depth < filmDepth && this.dt ? entryFaces(w, id, c) : 0
      state.reach = state.inlets ? 0 : 1
    }
    state.wet = wet
    if (wet && state.reach < 1 && this.dt) {
      // Finish each front once. Reversals and receding water must never
      // cut a hole in an already continuous film.
      state.reach = Math.min(1, Math.max(state.reach + this.dt * 4, c.depth / filmDepth))
    }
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
