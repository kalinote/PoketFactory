import type { WorldState } from '@/core/types/game'
import type { Face } from '@/core/types/space'
import { stepLength } from '@/data/scale'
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
  solid,
  UP,
} from '@/world/space/geometry'
import { aperture, clearFace, roomOpening } from '@/world/space/links'
import type { Column } from '@/world/space/surface'

interface Stream {
  speed: number
  fall: number
  rebound: number
}

export interface Motion {
  streams: Stream[]
  driftX: number
  driftY: number
  vx: number
  vy: number
  collision: number
  pulse: number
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

// Depth-averaged cell widths/s. Thin films use a minimum section to
// prevent a trace parcel from looking like a high-speed torrent.
export function surfaceSpeed(q: number, capacity: number, depth: number) {
  return q / (capacity * Math.max(0.04, depth))
}

export function intensity(speed: number) {
  return Math.sqrt(Math.abs(speed) / (0.34 + Math.abs(speed)))
}

function blocked(w: WorldState, id: number, side: Face) {
  const s = w.space,
    to = adjacent(s, id, side)
  if (to < 0 || solid(w, to)) return true
  const p = panelAt(s, id, side)
  return !aperture(p) || !clearFace(w, id, side, to, p) || !roomOpening(w, id, to, side)
}

function advanceStreams(w: WorldState, c: Column, state: Motion, dt: number, elapsed: number) {
  const s = w.space
  const flow = s.currents.get(c.liquid)
  const falling = c.drop === undefined ? undefined : s.currents.get(c.drop)
  const cap = cellVolume(w, c.liquid >= 0 ? c.liquid : c.floor)
  const ease = 1 - Math.exp(-9 * dt)
  let first = 0,
    second = 0
  for (const side of DIRECTIONS) {
    const branch = state.streams[side]!
    const rate = flow?.faces?.[side] ?? 0
    const ms = flow?.speeds?.[side]
    // Use measured speed over the wetted face. Only the display damps
    // paper-thin films. Unknown sections fall back to a depth average.
    const speed =
      ms === undefined ? surfaceSpeed(rate, cap, c.depth) : (ms / stepLength(s)) * Math.min(1, c.depth / 0.04)
    branch.speed += (speed - branch.speed) * ease
    const power = intensity(branch.speed)
    const oppositeSide = opposite[side]
    const hit =
      rate > 0 &&
      c.liquid >= 0 &&
      blocked(w, c.liquid, oppositeSide) &&
      (flow?.faces?.[oppositeSide] ?? 0) >= 0
    branch.rebound += ((hit ? intensity(speed) : 0) - branch.rebound) * ease
    const lip = flow?.lips?.[side]
    const incoming = falling?.faces?.[side] ?? 0
    const gap =
      incoming > 0 && c.drop !== undefined
        ? heightOf(c.drop) - c.top
        : lip !== undefined && lip <= w.level
          ? lip - c.top
          : 0
    const impact =
      Math.min(1, Math.sqrt(Math.max(0, gap - 0.05))) *
      intensity(Math.max(0, incoming > 0 ? incoming : rate) / (cap * 0.2))
    branch.fall += (impact - branch.fall) * ease
    if (branch.speed > 0) {
      second = Math.max(second, Math.min(first, power))
      first = Math.max(first, power)
    }
  }
  // Opposite signed face samples combine into the mean flow vector.
  // Integrate displacement so changing speed never jumps the texture.
  const north = state.streams[0]!.speed,
    east = state.streams[1]!.speed,
    south = state.streams[2]!.speed,
    west = state.streams[3]!.speed
  state.vx = (west - east) / 2
  state.vy = (north - south) / 2
  const speed = Math.hypot(state.vx, state.vy)
  const shift = (elapsed * 2.4 * intensity(speed)) / Math.max(0.001, speed)
  state.driftX = (state.driftX + shift * state.vx + 1) % 1
  state.driftY = (state.driftY + shift * state.vy + 1) % 1
  const opposing = Math.max(0, Math.min(west, east), Math.min(north, south))
  const net = north + east + south + west
  // A diagonal through-current has two entry faces but no collision.
  state.collision = Math.min(second, intensity(Math.max(opposing, net * 0.25)))
  const plunge = Math.max(0, flow?.faces?.[UP] ?? 0, -(falling?.faces?.[DOWN] ?? 0))
  state.pulse = (state.pulse + elapsed * (0.65 + 1.8 * Math.max(first, intensity(plunge / cap)))) % 1
}

// Keep a visual history per visible column. The top parcel can change Z
// every tick near a full layer, even when the surface barely moves.
export class LiquidMotion {
  private columns = new Map<number, Motion>()
  private space?: WorldState['space']
  private level = 0
  private frame = 0
  private dt = 0
  private elapsed = 0
  time = 0

  begin(w: WorldState, elapsed: number, speed = 1) {
    if (this.space !== w.space || this.level !== w.level) {
      this.columns.clear()
      this.space = w.space
      this.level = w.level
    }
    for (const [id, state] of this.columns) if (state.frame !== this.frame) this.columns.delete(id)
    this.frame++
    this.dt = Math.min(elapsed, 0.05)
    this.elapsed = this.dt * speed
    this.time += this.elapsed
  }

  sample(w: WorldState, id: number, c: Column) {
    const s = w.space
    const flow = s.currents.get(c.liquid)
    const target = flow ? Math.min(1, flow.rate / (cellVolume(w, c.liquid) * 0.012)) : 0
    const drop = c.drop
    // Ignore skim moving across a nearly full surface. A real gap and
    // appreciable volume are both needed to produce a visible splash.
    let splash =
      drop === undefined
        ? 0
        : Math.min(1, Math.max(0, heightOf(drop) - c.top - 0.015) * 8) *
          Math.min(1, liquidAt(s, drop) / (cellVolume(w, drop) * 0.0015))
    const plunge = flow?.faces?.[UP] ?? 0
    if (plunge > 0 && c.liquid >= 0) {
      const gap = heightOf(c.liquid) + 1 - c.top
      splash = Math.max(
        splash,
        Math.min(1, Math.max(0, gap - 0.08) * 3) * intensity(plunge / (cellVolume(w, c.liquid) * 0.1)),
      )
    }
    let state = this.columns.get(id)
    const wet = c.liquid >= 0
    if (!state) {
      if (!target && !splash && (!wet || c.depth >= filmDepth)) return
      state = {
        streams: DIRECTIONS.map(() => ({ speed: 0, rebound: 0, fall: 0 })),
        driftX: 0,
        driftY: 0,
        vx: 0,
        vy: 0,
        collision: 0,
        pulse: 0,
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
    advanceStreams(w, c, state, this.dt, this.elapsed)
    // Fade the old direction before turning. Alternating ticks cancel.
    if (flow && state.strength < 0.025) state.dir = flow.dir
    const desired = flow && state.dir !== flow.dir ? -target : target
    state.strength = Math.max(0, state.strength + (desired - state.strength) * (1 - Math.exp(-5 * this.dt)))
    if (splash) state.drop = drop ?? c.liquid
    state.splash += (splash - state.splash) * (1 - Math.exp(-6 * this.dt))
    return state
  }
}

// No visible jump when a travelling highlight returns to its origin.
export function pulseOpacity(phase: number) {
  return Math.min(1, phase * 5, (1 - phase) * 5)
}
