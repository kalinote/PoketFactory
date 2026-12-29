import type { Actuator, Building, Signal, SignalControl } from '@/core/types/building'
import type { GameState, WorldState } from '@/core/types/game'
import type { Panel } from '@/core/types/space'
import { COLS, ROWS } from '@/data/balance'
import { heightOf, MAX_HEIGHT } from '@/world/space/geometry'
import { surfaces } from '@/world/space/sections'
import { controlPoint, isFlow, measure, signals } from './probes'

export { signals }
// Body 1–9 control indices are fixed. Extended probes use the named
// local / PF 11 representation instead of reinterpreting a historic bit.
export const SIGNAL_LIST: readonly Signal[] = ['temperature', 'pressure', 'level']

export function isActuator(b: Building): b is Actuator {
  return (
    b.type === 'compressor' ||
    b.type === 'regulator' ||
    b.type === 'valve' ||
    b.type === 'steam_trap' ||
    b.type === 'pump'
  )
}
export function readSignal(game: GameState, x: number, y: number, signal: Signal) {
  return measure(game, { x, y, z: game.world.level, kind: 'device' }, signal).value
}

export function validControl(c: SignalControl) {
  const p = c.probe
  if (
    !Object.hasOwn(signals, c.signal) ||
    !Number.isInteger(c.x) ||
    !Number.isInteger(c.y) ||
    c.x < 0 ||
    c.y < 0 ||
    c.x >= COLS ||
    c.y >= ROWS
  )
    return false
  if (p) {
    if (!Number.isInteger(p.z) || Math.abs(p.z) > MAX_HEIGHT) return false
    if (p.kind === 'panel' && p.face === undefined) return false
    if (p.kind !== 'cell' && (!p.tag || !Number.isSafeInteger(p.tag) || p.tag < 1)) return false
    if (p.kind === 'cell' && p.tag !== undefined) return false
    if (p.face !== undefined && (!Number.isInteger(p.face) || p.face < 0 || p.face > 5)) return false
    if (c.average && !isFlow(c.signal)) return false
  } else if (!SIGNAL_LIST.includes(c.signal)) return false
  if (
    (c.remaining ?? 0) > (c.delay ?? 0) ||
    (c.remaining ?? 0) < 0 ||
    (c.delay ?? 0) > 60 ||
    (c.delay ?? 0) < 0
  )
    return false
  if (c.failOpen !== undefined && !(c.failOpen >= 0 && c.failOpen <= 1)) return false
  const { min, max } = signals[c.signal]
  const precision = p ? 1e5 : 10
  return (
    c.low >= min &&
    c.low < c.high &&
    c.high <= max &&
    [c.low, c.high].every((v) => Math.abs(Math.round(v * precision) - v * precision) < 1e-6)
  )
}

type Target = Actuator | Panel
function sample(game: GameState, b: Target, z: number) {
  const c = b.control!
  const v = measure(game, controlPoint(c, z), c.signal).value
  if (v === null || !Number.isFinite(v)) return null
  return c.resume ?? v
}

// High/low hysteresis with an optional continuous crossing delay. A lost
// source cancels any pending transition. A spring can move a gate to its
// fail-safe stop without power, but never beyond it.
function apply(b: Target, reading: number | null, dt: number) {
  const c = b.control!
  const last = c.running
  c.resume = undefined
  if (c.manual) {
    b.signalValue = reading
    return false
  }
  const value =
    reading !== null && c.average && c.last !== undefined
      ? c.last + (reading - c.last) * (1 - Math.exp(-dt))
      : reading
  b.signalValue = value
  const gate = 'fitting' in b
  const unpowered = gate && !(b.driveRatio && b.driveRatio > 0)
  if (value !== null && c.probe) c.last = value
  if (value === null || unpowered) {
    c.running = false
    c.remaining = undefined
  } else {
    const held = c.latch ?? c.running
    const wanted = value >= c.high ? c.above : value <= c.low ? !c.above : held
    if (wanted === held || !c.delay) {
      c.running = wanted
      c.remaining = undefined
    } else {
      c.remaining = Math.max(0, (c.remaining ?? c.delay) - dt)
      c.running = c.remaining > 1e-8 ? held : wanted
      if (c.running === wanted) c.remaining = undefined
    }
    if (c.probe) c.latch = c.running
  }
  if (c.running !== last && c.probe) c.changes = (c.changes ?? 0) + 1
  if (gate) {
    const failed = unpowered || value === null
    const to = failed ? (c.failOpen ?? 0) : Number(c.running)
    b.targetOpening = to
    const stroke = 0.5 * dt * (failed ? 1 : b.driveRatio!)
    const difference = to - b.opening
    b.opening = Math.abs(difference) <= stroke + 1e-9 ? to : b.opening + Math.sign(difference) * stroke
    return false
  }
  if (b.type === 'valve') b.open = c.running
  return last !== c.running && (b.type === 'pump' || b.type === 'compressor')
}

export function sampleControl(game: GameState, b: Target) {
  return b.control ? apply(b, sample(game, b, game.world.level), 0) : false
}

// While under manual control a device behaves exactly as an unwired one.
// Preserve the last automatic request so re-entry into the deadband is stable.
export function manualControl(game: GameState, b: Target, manual: boolean) {
  const c = b.control
  if (!c || !!c.manual === manual) return
  c.manual = manual
  c.remaining = c.resume = undefined
  if (manual) {
    c.latch ??= c.running
    if ('fitting' in b) b.targetOpening = undefined
    else if (b.type === 'valve') c.running = true
  } else {
    c.running = c.latch ?? false
    sampleControl(game, b)
  }
}

// Snapshot the same completed physical step on *all* floors before
// changing any output, demand or gate. A later loop consumes the requests.
export function sampleAllControls(game: GameState, worlds: WorldState[], dt: number) {
  const pending: { world: WorldState; target: Target; value: number | null }[] = []
  for (const world of worlds) {
    for (const row of world.grid)
      for (const b of row)
        if (b && 'control' in b && b.control && isActuator(b))
          pending.push({ world, target: b, value: sample(game, b, world.level) })
  }
  const s = game.world.space
  if (s.panels.size)
    for (const p of surfaces(s).vents)
      if (p.control) {
        const z = heightOf(p.cell)
        const world = worlds.find((w) => w.level === z)
        // A layer with panels but no machines has no electrical network.
        if (!world) p.driveRatio = 0
        pending.push({ world: world ?? game.world, target: p, value: sample(game, p, z) })
      }
  const changed = new Set<WorldState>()
  for (const { world, target, value } of pending) {
    const connected = 'fitting' in target && !!target.opening
    if (apply(target, value, dt)) changed.add(world)
    if ('fitting' in target && connected !== !!target.opening) s.gateRevision = (s.gateRevision ?? 0) + 1
  }
  return changed
}

export function sampleControls(game: GameState) {
  return sampleAllControls(game, [game.world], 0).size > 0
}
