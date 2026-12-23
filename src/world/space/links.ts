import type { WorldState } from '@/core/types/game'
import type { Face, Panel } from '@/core/types/space'
import { AREA, airPassage } from '@/data/atmosphere'
import {
  adjacent,
  buildingAt,
  cellVolume,
  DOWN,
  FACES,
  gasVolume,
  heightOf,
  opposite,
  panelAt,
  solid,
  UP,
  waterAt,
} from './geometry'

export function aperture(p: Panel | undefined) {
  return !p ? 1 : p.fitting === 'valve' ? p.opening : 0
}
export function submerged(w: WorldState, id: number, dir: Face, height: number) {
  const water = waterAt(w.space, id)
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
  const p = panelAt(w.space, id, d)
  const open = aperture(p)
  if (!open || gasVolume(w, id) < 1e-7 || (other >= 0 && gasVolume(w, other) < 1e-7)) return 0
  // Condensate falling through an open shaft does not span the whole
  // section. A flooded cell or a submerged aperture still seals it.
  if (d >= UP) {
    const upper = d === UP ? other : id
    if (upper >= 0 && waterAt(w.space, upper) > 0) {
      if (p) return 0
      return (open * roomOpening(w, id, other, d) * gasVolume(w, upper)) / cellVolume(w, upper)
    }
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
    water += waterAt(s, id)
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
