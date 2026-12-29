import type { GameState } from '@/core/types/game'
import type { Grain, Panel, Space } from '@/core/types/space'
import { mesh } from '@/data/interfaces'
import { adjacent, buildingAt, cellVolume, faceKey, gasVolume, opposite, solid } from '@/world/space/geometry'
import { screenLoad, clearFace, roomOpening, slot, submerged } from '@/world/space/links'
import { surfaces } from '@/world/space/sections'
import { salts } from '../fluid/solids'
import { contactHeat } from '../thermal/physics'
import { takeSolid } from './sediment'
import { pinAir } from './matter'
import { facePressure } from './head'
import { readAir } from '../environment/air'
import { isContainer } from '@/buildings/guards'

// Grain.amount is occupied L throughout. Only the bed and balance use
// dry-solution equivalents. No dissolved stock passes through this API.
export function addGrain(s: Space, id: number, a: Grain) {
  if (!(a.amount > 0)) return
  const list = s.grains.get(id) ?? []
  const old = list.find(
    (b) =>
      a.key === b.key &&
      a.um === b.um &&
      a.line === b.line &&
      a.settled === b.settled &&
      a.face === b.face &&
      a.group === b.group,
  )
  if (old) {
    old.temp += ((a.temp - old.temp) * a.amount) / (a.amount + old.amount)
    old.amount += a.amount
  } else list.push({ ...a })
  s.grains.set(id, list)
}
export interface Transfer {
  from: number
  to: number
  group: string
  fraction: number
  panel?: Panel
  fromLine?: boolean
  toLine?: boolean
}
// Share an immutable donor snapshot across all competing branches.
// Rejected particles remain in place even when their carrier has left.
export function carryGrains(g: GameState, moves: Transfer[]) {
  const w = g.world,
    s = w.space
  if (!s.grains.size) return
  const requests: { a: Grain; move: Transfer; n: number; screen?: number }[] = []
  const outgoing = new Map<Grain, number>(),
    incoming = new Map<number, number>()
  for (const move of moves) {
    const { from, to, group, fraction, panel } = move
    if (to < 0 || from === to || !(fraction > 0) || solid(w, to)) continue
    for (const a of s.grains.get(from) ?? []) {
      if (a.settled || a.face !== undefined || !!a.line !== !!move.fromLine || a.group !== group) continue
      const screen = panel && mesh(panel)
      const blocked =
        panel && screen?.screen && a.um >= screen.pore ? faceKey(s, panel.cell, panel.dir) : undefined
      const n = a.amount * fraction
      requests.push({ a, move, n, screen: blocked })
      outgoing.set(a, (outgoing.get(a) ?? 0) + n)
      if (blocked === undefined) incoming.set(to, (incoming.get(to) ?? 0) + n)
    }
  }
  for (const [id, n] of incoming) {
    pinAir(g, id)
    const air = readAir(g, id)
    incoming.set(id, Math.max(0, Math.min(1, (gasVolume(w, id) * (1 - air.pressure / 12) - 1e-7) / n)))
  }
  const scale = new Map<Grain, number>()
  for (const [a, n] of outgoing) scale.set(a, Math.min(1, a.amount / n))
  const credits: { id: number; a: Grain }[] = []
  for (const { a, move, n, screen } of requests) {
    const id = screen === undefined ? move.to : move.from
    const amount = Math.min(a.amount, n * scale.get(a)! * (screen === undefined ? incoming.get(id)! : 1))
    if (!(amount > 0)) continue
    pinAir(g, move.from)
    a.amount -= amount
    credits.push({ id, a: { ...a, amount, face: screen, line: move.toLine || undefined } })
  }
  for (const { id, a } of credits) addGrain(s, id, a)
  for (const { panel } of moves) if (panel && mesh(panel)?.screen) screenLoad(s, panel)
  for (const { from } of moves) prune(s, from)
}
function prune(s: Space, id: number) {
  const grains = s.grains.get(id)
  if (!grains) return
  const left = grains.filter((a) => a.amount > 0)
  if (!left.length) s.grains.delete(id)
  else if (left.length !== grains.length) s.grains.set(id, left)
}

// Reverse pressure lifts the cake before the ordinary face solve. This
// works even at 100% blockage. It cannot create a flushing stream itself.
export function backwash(g: GameState, dt: number) {
  const w = g.world,
    s = w.space
  for (const p of surfaces(s).vents) {
    if (!mesh(p)?.screen) continue
    const key = faceKey(s, p.cell, p.dir),
      other = adjacent(s, p.cell, p.dir)
    if (
      other >= 0 &&
      p.opening &&
      mesh(p)?.porosity &&
      roomOpening(w, p.cell, other, p.dir) &&
      clearFace(w, p.cell, p.dir, other, p)
    ) {
      for (const id of [p.cell, other]) {
        const source = id === p.cell ? other : p.cell
        if (!s.liquids.has(source)) continue
        const dir = source === p.cell ? p.dir : opposite[p.dir]
        const h = slot(p).lo
        if (!submerged(w, source, dir, h)) continue
        const dp = facePressure(g, source, dir, h) - facePressure(g, id, opposite[dir], h)
        if (dp <= 0.0001) continue
        for (const a of [...(s.grains.get(id) ?? [])]) {
          if (a.face !== key) continue
          const part = Math.min(1, dt * Math.sqrt(dp) * 25 * p.opening)
          const amount = part >= 1 || a.amount < 1e-8 ? a.amount : a.amount * part
          a.amount -= amount
          addGrain(s, id, { ...a, face: undefined, amount })
        }
        prune(s, id)
      }
    }
    screenLoad(s, p)
  }
}

export function stepParticles(g: GameState, dt: number) {
  const w = g.world,
    s = w.space
  // A complete phase change can remove and reinsert a cell. Process
  // only the original entries so that it cannot settle twice this tick.
  for (const [id, list] of [...s.grains]) {
    const changes: Grain[] = []
    for (const a of list) {
      const rule = salts.get(a.key)!
      if (a.line) {
        const pipe = buildingAt(w, id)
        if (pipe && isContainer(pipe)) continue
        a.line = undefined
      }
      const layers = s.liquids.get(id)?.layers
      const l = a.settled ? layers?.[0] : layers?.find((l) => l.group === a.group)
      const cap = (rule.solidCp * a.amount) / rule.solidRatio
      if (l && cap) {
        const q = contactHeat(a.temp - l.temp, cap, l.capacity, cap * 2, dt)
        a.temp -= q / cap
        l.temp += q / l.capacity
      }
      if (a.face !== undefined) continue
      if (a.settled) {
        const amount = l ? a.amount * Math.min(1, (dt * (s.currents.get(id)?.rate ?? 0)) / l.liters) : 0
        if (l && amount > 1e-12) {
          a.amount -= amount
          changes.push({ ...a, amount, group: l.group, settled: undefined })
        }
        continue
      }
      // Stokes settling in m/s, density kg/L, viscosity mPa.s.
      const rate = l
        ? (Math.max(0, rule.kg / rule.solidRatio - l.density) * 9.81 * a.um ** 2 * 1e-6) / (18 * l.viscosity)
        : 0
      const fraction = l ? Math.min(1, (rate * dt * cellVolume(w, id)) / l.liters) : 1
      const amount = a.amount < 1e-10 ? a.amount : a.amount * fraction
      if (amount > 0) {
        a.amount -= amount
        changes.push({ ...a, amount, settled: true })
      }
    }
    prune(s, id)
    for (const a of changes) addGrain(s, id, a)
  }
  // Resuspension consumes actual deposited material, driven by local flow.
  for (const [id, d] of s.deposits) {
    const l = s.liquids.get(id)?.layers[0]
    const rate = s.currents.get(id)?.rate ?? 0
    if (!l || !rate) continue
    for (const [key, n] of Object.entries(d.amounts)) {
      const rule = salts.get(key)
      if (!rule?.particles) continue
      const fraction = Math.min(1, (dt * rate) / l.liters)
      const amount = n * fraction
      if (amount < 1e-12) continue
      takeSolid(s, id, key, amount, d.temp)
      for (const [um, share] of rule.particles)
        addGrain(s, id, { key, um, amount: amount * rule.solidRatio * share, temp: d.temp, group: l.group })
    }
  }
}
