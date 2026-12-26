import { AREA } from '@/data/atmosphere'
import type { WorldState } from '@/core/types/game'
import type { Face, Panel } from '@/core/types/space'
import {
  adjacent,
  buildingAt,
  cellId,
  cellVolume,
  depositAt,
  DOWN,
  faceKey,
  heightOf,
  lakeCell,
  liquidAt,
  naturalRock,
  panelAt,
  solid,
  UP,
} from './geometry'

/** Floor heights, in cells, use the bottom of a voxel as datum. A surface
 * is a vertical ray, not a request to change the current machinery plane. */
export interface Column {
  bed: number
  top: number
  floor: number
  liquid: number
  depth: number
  /** Highest parcel separated from the bed by a gas gap. */
  drop?: number
  cap: Panel | undefined
  device: number
  cut: boolean
}

// Immutable change sets are published by editSpace. The small fringe is
// what needs a contact shadow on otherwise completely untouched ground.
const terraces = new WeakMap<Set<number>, { tops: Map<number, number>; fringe: Set<number> }>()
export function terracesOf(w: WorldState) {
  const { changed, replacedRocks, maxZ } = w.space
  const old = terraces.get(changed)
  if (old) return old
  const tops = new Map<number, number>(),
    fringe = new Set<number>()
  function mark(id: number) {
    const z = heightOf(id)
    if (z < 0 || (z === 0 && !solid(w, id))) return
    const xy = id % AREA
    if ((tops.get(xy) ?? 0) > z) return
    tops.set(xy, Math.min(maxZ, z + 1))
    fringe.add(xy)
    for (const d of [0, 1, 2, 3] as const) {
      const at = adjacent(w.space, xy, d)
      if (at >= 0) fringe.add(at)
    }
  }
  for (const id of changed) mark(id)
  if (replacedRocks) for (const id of replacedRocks) mark(id)
  const value = { tops, fringe }
  terraces.set(changed, value)
  return value
}
// Reuse the last projection for underground work and changed faces. For a
// terrace, recompute only the affected columns and the four touching edges.
// The previous index stays available to a cancelled draft or immediate undo.
export function refreshTerraces(base: WorldState, draft: WorldState, edits: Iterable<number>) {
  const current = terraces.get(base.space.changed)
  if (!current) return
  const columns = new Set<number>()
  for (const id of edits) if (heightOf(id) >= 0) columns.add(id % AREA)
  const s = draft.space
  if (!columns.size) {
    terraces.set(s.changed, current)
    return
  }
  // Large rectangles are cheaper to index once from the new sparse set.
  if (columns.size > current.tops.size + 32) return
  const tops = new Map(current.tops),
    fringe = new Set(current.fringe)
  const edges = new Set(columns),
    dirs = [0, 1, 2, 3] as const
  for (const xy of columns) {
    tops.delete(xy)
    for (let z = s.maxZ; z >= 0; z--) {
      const id = xy + cellId(0, 0, z)
      if (solid(draft, id) && !naturalRock(draft, id)) {
        tops.set(xy, Math.min(s.maxZ, z + 1))
        break
      }
    }
    for (const d of dirs) {
      const at = adjacent(s, xy, d)
      if (at >= 0) edges.add(at)
    }
  }
  for (const xy of edges) {
    if (tops.has(xy) || dirs.some((d) => tops.has(adjacent(s, xy, d)))) fringe.add(xy)
    else fringe.delete(xy)
  }
  terraces.set(s.changed, { tops, fringe })
}

export function skyLevel(w: WorldState, x: number, y: number) {
  return terracesOf(w).tops.get(cellId(x, y, 0)) ?? 0
}

/** Follow exposed terrain without changing the active plane of a machine.
 * In a slice, a solid hit refers to that voxel (horizontal tunnelling). */
export function terrainColumn(
  w: WorldState,
  x: number,
  y: number,
  follow: boolean,
  reveal = false,
  level = w.level,
) {
  if (!follow) return columnAt(w, x, y, level, reveal)
  let top = skyLevel(w, x, y)
  // An upward displacement can leave a continuous liquid column above
  // the previous sky plane. Its upper surface is still selectable.
  if (w.space.liquids.size) while (top < w.space.maxZ && w.space.liquids.has(cellId(x, y, top + 1))) top++
  return columnAt(w, x, y, top, reveal)
}

/** Ordinary machinery rests on the visible floor. Special mounts such as
 * water pumps and supported bridges are resolved by their own placement rules. */
export function footingLevel(w: WorldState, x: number, y: number) {
  const c = terrainColumn(w, x, y, true)
  if (c.cut || c.liquid >= 0 || c.bed > skyLevel(w, x, y)) return skyLevel(w, x, y)
  return c.bed
}

export function columnAt(w: WorldState, x: number, y: number, level = w.level, reveal = false): Column {
  const s = w.space
  const first = cellId(x, y, level)
  const cut = solid(w, first)
  let floor = first,
    bed = level,
    top = -Infinity,
    liquid = -1,
    depth = 0,
    detachedDepth = 0,
    drop: number | undefined,
    device = -1
  let cap: Panel | undefined
  if (cut) {
    // At the surface a boulder is a raised block. A negative cut exposes
    // rock for horizontal tunnelling, not the roof of an unobserved cave.
    return { floor, bed: level + 1, top: level + 1, liquid, depth, cap, device, cut }
  }
  for (let id = first; id >= 0; id = adjacent(s, id, DOWN)) {
    const z = heightOf(id)
    if (s.panels.size && !reveal && id === first && (cap = panelAt(s, id, UP))) {
      return { floor: id, bed: z + 1, top: z + 1, liquid, depth, cap, device, cut }
    }
    if (device < 0 && buildingAt(w, id)) device = id
    floor = id
    bed = z
    const amount = liquidAt(s, id)
    // Only a connected column can raise the pool surface. A parcel over
    // a gas gap is still visible (and selectable) as a separate droplet.
    if (liquid >= 0 && amount + depositAt(s, id) < cellVolume(w, id) * (1 - 1e-7)) {
      if (drop === undefined) {
        drop = liquid
        detachedDepth = depth
      }
      depth = 0
      top = -Infinity
      liquid = -1
    }
    if (amount > 0) {
      const vol = cellVolume(w, id)
      if (liquid < 0) {
        liquid = id
        top = z + Math.min(1, (amount + depositAt(s, id)) / vol)
      }
      depth += amount / vol
    }
    if (s.panels.size && (cap = panelAt(s, id, DOWN))) break
    const below = adjacent(s, id, DOWN)
    if (below < 0 || solid(w, below)) {
      if (lakeCell(w, below)) {
        // Old saves have a boundary at the bank, not a drawable parcel.
        bed = z - 1
        top = z
        floor = liquid = below
        depth = 1
      }
      break
    }
  }
  // Immediately after excavation the entire column can be in free fall.
  // Preserve its measured thickness without projecting it onto the new bed.
  if (liquid < 0 && drop !== undefined) depth = detachedDepth
  return { bed, top: Math.max(top, bed), floor, liquid, depth, cap, device, cut, drop }
}

// columnAt has already stopped at rock, a closed cover or the first
// device. Only liquid above the line attenuates it, including on spans
// over a much deeper bed. The active plane is drawn separately.
export function deviceOpacity(w: WorldState, c: Column) {
  const id = c.device
  if (id < 0 || c.cut || c.bed > heightOf(id)) return 0
  const z = heightOf(id)
  if (z >= w.level) return 1
  if (depositAt(w.space, id) >= cellVolume(w, id) / 4) return 0
  const cover = Math.max(0, Math.min(c.depth, c.top - z))
  return Math.pow(0.93, w.level - z) * Math.pow(0.66, cover)
}

export interface FaceHit {
  cell: number
  dir: Face
}
// Work in cell fractions so that zoom and device pixel ratio never change
// which side owns a shared panel. Only present physically hit candidates.
export function pickFaces(
  w: WorldState,
  x: number,
  y: number,
  fx: number,
  fy: number,
  reveal = false,
  tolerance = 0.23,
  follow = false,
) {
  const s = w.space
  const hits: FaceHit[] = []
  const distances = [fy, 1 - fx, 1 - fy, fx]
  const dirs = ([0, 1, 2, 3] as const)
    .filter((d) => distances[d]! < tolerance)
    .sort((a, b) => distances[a]! - distances[b]!)
  const level = follow ? skyLevel(w, x, y) : w.level
  const c = columnAt(w, x, y, level, reveal)
  const covered = c.cap && c.bed > level
  const seen = new Set<number>()
  for (let z = level; z >= Math.min(level, c.bed); z--) {
    const cell = cellId(x, y, z)
    for (const dir of dirs) {
      const k = faceKey(s, cell, dir)
      const p = s.panels.get(k)
      if (p && !seen.has(k)) {
        hits.push({ cell: p.cell, dir: p.dir })
        seen.add(k)
      }
    }
    if (covered) break
  }
  if (!hits.length && c.cap) hits.push({ cell: c.cap.cell, dir: c.cap.dir })
  return hits
}

// A visible cover shields the machine underneath. A machine shields its
// footing, but a nearby wall can still be targeted from either side.
export function demolitionFace(
  w: WorldState,
  x: number,
  y: number,
  fx: number,
  fy: number,
  touch: boolean,
  reveal = false,
  follow = false,
) {
  const id = cellId(x, y, follow ? skyLevel(w, x, y) : w.level)
  const cover = panelAt(w.space, id, UP)
  if (cover && !reveal) return cover
  const hit = pickFaces(w, x, y, fx, fy, reveal, touch ? 0.32 : 0.23, follow)[0]
  if (!hit || (hit.dir >= UP && buildingAt(w, id))) return
  return panelAt(w.space, hit.cell, hit.dir)
}
