import { areaFactor } from '@/data/scale'
import { mesh } from '@/data/interfaces'
import type { WorldState } from '@/core/types/game'
import type { Face, Space, Panel } from '@/core/types/space'
import { AREA, airPassage } from '@/data/atmosphere'
import {
  adjacent,
  buildingAt,
  cellVolume,
  DOWN,
  depositAt,
  faceKey,
  FACES,
  gasVolume,
  MIN_VENT_L,
  heightOf,
  opposite,
  panelAt,
  solid,
  UP,
  liquidAt,
} from './geometry'

export function aperture(p: Panel | undefined) {
  if (!p) return 1
  const m = mesh(p)
  if (m) {
    const { lo, hi } = slot(p)
    return (p.span && p.dir < UP ? hi - lo : 1) * p.opening * m.porosity * (1 - (p.clog ?? 0))
  }
  if (p.fitting !== 'valve') return 0
  if (!p.span || p.dir >= UP) return p.opening
  const { lo, hi } = slot(p)
  return hi - lo
}
// Height is the centre line. A finite vertical slit is clipped to its
// panel. Deposits mask only the portion that they actually cover.
type Opening = Pick<Panel, 'dir' | 'height' | 'span' | 'opening' | 'fitting'>
export function slot(p: Opening) {
  const half = (p.span ?? 0) / 2
  const lo = Math.max(0, p.height - half),
    top = Math.min(1, p.height + half)
  // A sluice lifts from its sill. Keep point valves and pipe sockets at
  // their old sampling elevation, with a separately throttled section.
  const hi = p.fitting === 'valve' && p.dir < UP ? lo + (top - lo) * p.opening : top
  return { lo, hi }
}
// Fraction of a whole face open inside a vertical band. Wet and dry
// regions share the same sill, obstruction, porosity and valve travel.
export function openBand(p: Panel, low: number, high: number) {
  if (high <= low) return 0
  if (!p.span || p.dir >= UP) return p.dir >= UP || (low <= p.height && p.height < high) ? aperture(p) : 0
  const { lo, hi } = slot(p)
  return hi > lo ? (aperture(p) * Math.max(0, Math.min(hi, high) - Math.max(lo, low))) / (hi - lo) : 0
}
export function wallBand(p: Panel, low: number, high: number) {
  const band = Math.max(0, high - low)
  if (p.dir >= UP) return band * (1 - aperture(p))
  // Historical point valves have a calibrated throat, not a full window.
  if (!p.span) return band * (1 - 0.2 * aperture(p))
  return Math.max(0, band - openBand(p, low, high))
}
export function clearance(w: WorldState, id: number, dir: Face, p: Opening) {
  if (!p.span || dir >= UP) return buried(w, id, dir, p.height) ? 0 : 1
  const { lo, hi } = slot(p)
  if (hi <= lo) return 0
  return Math.max(0, (hi - Math.max(lo, depositAt(w.space, id) / cellVolume(w, id))) / (hi - lo))
}
// Deposits occupy the bottom slab. Side sockets lie at one exact elevation.
// A clear face has a continuous aperture above the higher of both beds.
export function buried(w: WorldState, id: number, dir: Face, height: number) {
  const bed = depositAt(w.space, id)
  if (!bed) return false
  return dir === DOWN || bed >= cellVolume(w, id) * (dir === UP ? 1 : height) - 1e-9
}
export function clearFace(w: WorldState, id: number, dir: Face, other: number, p: Panel | undefined) {
  if (!w.space.deposits.size && !w.space.grains.size) return 1
  if (p) return Math.min(clearance(w, id, dir, p), other >= 0 ? clearance(w, other, opposite[dir], p) : 1)
  if (dir >= UP) {
    return buried(w, id, dir, 0) || (other >= 0 && buried(w, other, opposite[dir], 0)) ? 0 : 1
  }
  return Math.max(
    0,
    1 -
      Math.max(
        depositAt(w.space, id) / cellVolume(w, id),
        other < 0 ? 0 : depositAt(w.space, other) / cellVolume(w, other),
      ),
  )
}
export function submerged(w: WorldState, id: number, dir: Face, height: number) {
  const water = liquidAt(w.space, id) + depositAt(w.space, id)
  if (dir === DOWN) return water > 0
  const cap = cellVolume(w, id)
  return dir === UP ? water >= cap - 1e-8 : water > height * cap
}

export function boundary(w: WorldState, id: number) {
  const z = heightOf(id),
    a = w.atmosphere
  return (z >= 0 && z < a.map.layers ? a.spaces.get(id % AREA) : undefined) ?? a.map.base
}

export function obstruction(w: WorldState, id: number) {
  const b = buildingAt(w, id)
  return (b ? (airPassage[b.type] ?? 1) : 1) * boundary(w, id).permeability
}

// Legacy room boundaries and the adjustable upper damper remain actual
// apertures. A new panel can further restrict but never bypass one.
export function roomOpening(w: WorldState, id: number, other: number, d: Face) {
  if (other >= 0 && !w.atmosphere.spaces.size) return 1
  const a = boundary(w, id)
  if (other < 0) return d === DOWN ? 0 : a.opening
  const b = boundary(w, other)
  if (a.room === b.room) return 1
  const top = w.atmosphere.map.layers - 1
  if (d === UP && heightOf(id) === top) return a.opening
  if (d === DOWN && heightOf(other) === top) return b.opening
  return 0
}
export function gasLink(w: WorldState, id: number, d: Face, other = adjacent(w.space, id, d)) {
  return gasPassage(w, id, d, other, panelAt(w.space, id, d))
}

// During simultaneous air transport the whole batch observes the same
// volumes. Other consumers query the live geometry, including after edits.
export function gasPassage(
  w: WorldState,
  id: number,
  d: Face,
  other: number,
  p: Panel | undefined,
  left?: number,
  right?: number,
) {
  const s = w.space
  // A bare, dry face needs just two terrain checks. Empty equipment
  // space has positive volume and no aperture or liquid seal to sample.
  if (!p && other >= 0 && !s.deposits.size && !s.grains.size && !s.liquids.has(id) && !s.liquids.has(other)) {
    const blocked =
      (left === undefined ? solid(w, id) : !left) || (right === undefined ? solid(w, other) : !right)
    return blocked ? 0 : roomOpening(w, id, other, d)
  }
  const open = aperture(p) * clearFace(w, id, d, other, p)
  if (!open) return 0
  left ??= gasVolume(w, id)
  if (left < MIN_VENT_L) return 0
  if (other >= 0) {
    right ??= gasVolume(w, other)
    if (right < MIN_VENT_L) return 0
  }
  // Condensate falling through an open shaft does not span the whole
  // section. A flooded cell or a submerged aperture still seals it.
  if (d >= UP) {
    const upper = d === UP ? other : id
    if (upper >= 0 && liquidAt(w.space, upper) > 0) {
      if (p)
        return mesh(p)?.raised && !submerged(w, upper, 0, p.height) ? open * roomOpening(w, id, other, d) : 0
      return (open * roomOpening(w, id, other, d) * (d === UP ? right! : left)) / cellVolume(w, upper)
    }
  }
  if (d < 4 && p?.span) {
    const level = (cell: number) =>
      cell < 0 ? 0 : (liquidAt(w.space, cell) + depositAt(w.space, cell)) / cellVolume(w, cell)
    return openBand(p, Math.max(level(id), level(other)), 1) * roomOpening(w, id, other, d)
  }
  if (d < 4 && p && (submerged(w, id, d, p.height) || (other >= 0 && submerged(w, other, d, p.height))))
    return 0
  return open * roomOpening(w, id, other, d)
}

// The observation tool stops at the first proven outdoor route rather than
// enumerating all of the sky. Exact enclosure statistics are derived only
// for genuinely enclosed volumes. Geometry and the current gas path differ
// when a column has a liquid seal.
export function traceRegion(w: WorldState, start: number, kind: 'gas' | 'geometry' | 'shell' = 'geometry') {
  const s = w.space
  const queue: number[] = []
  const seen = new Set<number>()
  const parents = new Map<number, number>()
  const ports = new Set<number>()
  let capacity = 0,
    water = 0
  let escape: { id: number; dir: Face } | null = null
  if (!solid(w, start)) {
    seen.add(start)
    queue.push(start)
  }
  const search: Face[] = [UP, ...FACES.filter((d) => d !== UP)]
  for (let i = 0; i < queue.length && !escape; i++) {
    const id = queue[i]!
    capacity += cellVolume(w, id)
    water += liquidAt(s, id)
    for (const dir of search) {
      const other = adjacent(s, id, dir)
      const p = panelAt(s, id, dir)
      if (p && p.fitting !== 'wall') ports.add(p.cell * 6 + p.dir)
      if (seen.has(other) || (kind === 'shell' && p)) continue
      if (other >= 0 && solid(w, other)) continue
      const passage =
        kind === 'gas' ? gasLink(w, id, dir, other) : aperture(p) * roomOpening(w, id, other, dir)
      if (!passage) continue
      if (other < 0) {
        // Trace the exit back to its actual aperture. A neighbouring
        // parallel plate marks a missing tile in an otherwise closed face.
        let hop = id,
          exit = dir
        escape = { id: start, dir }
        for (;;) {
          const opening = panelAt(s, hop, exit)
          if (
            opening ||
            FACES.some((side) => {
              if (side === exit || side === opposite[exit] || adjacent(s, hop, side) < 0) return false
              const next = adjacent(s, hop, side)
              return !!panelAt(s, next, exit)
            })
          )
            escape = { id: hop, dir: exit }
          const parent = parents.get(hop)
          if (parent === undefined) {
            if (escape.id === start) escape.dir = exit
            break
          }
          const child = hop
          hop = parent
          exit = FACES.find((d) => adjacent(s, parent, d) === child) ?? dir
        }
        break
      }
      seen.add(other)
      parents.set(other, id)
      queue.push(other)
    }
  }
  return { escape, capacity, water, ports, cells: queue }
}

export function screenLoad(s: Space, p: Panel) {
  const key = faceKey(s, p.cell, p.dir)
  let held = 0
  for (const id of [p.cell, adjacent(s, p.cell, p.dir)])
    for (const grain of s.grains.get(id) ?? []) if (grain.face === key) held += grain.amount
  // Bed depth equivalent to 2 mm per unit thickness of the insert.
  const span = p.dir < 4 && p.span ? slot(p).hi - slot(p).lo : 1
  const capacity = 3 * areaFactor(s, p.dir) * span * (mesh(p)?.porosity ?? 1) * p.thickness
  p.clog = held ? Math.min(1, held / Math.max(1e-12, capacity)) : 0
  return { held, capacity }
}
