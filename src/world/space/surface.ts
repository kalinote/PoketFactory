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
  // Immediately after dredging the entire column can be in free fall.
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
) {
  const s = w.space
  const hits: FaceHit[] = []
  const distances = [fy, 1 - fx, 1 - fy, fx]
  const dirs = ([0, 1, 2, 3] as const)
    .filter((d) => distances[d]! < tolerance)
    .sort((a, b) => distances[a]! - distances[b]!)
  const c = columnAt(w, x, y, w.level, reveal)
  const covered = c.cap && c.bed > w.level
  const seen = new Set<number>()
  for (let z = w.level; z >= Math.min(w.level, c.bed); z--) {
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
) {
  const id = cellId(x, y, w.level)
  const cover = panelAt(w.space, id, UP)
  if (cover && !reveal) return cover
  const hit = pickFaces(w, x, y, fx, fy, reveal, touch ? 0.32 : 0.23)[0]
  if (!hit || (hit.dir >= UP && buildingAt(w, id))) return
  return panelAt(w.space, hit.cell, hit.dir)
}
