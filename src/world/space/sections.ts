import { inserts } from '@/data/interfaces'
import type { Face, Panel, Space } from '@/core/types/space'
import { adjacent, cellId, faceKey, opposite, siteOf, UP } from './geometry'

export const EDGE = 8
export function section(x: number, y: number, z: number) {
  return cellId(Math.floor(x / EDGE), Math.floor(y / EDGE), z)
}
interface EdgeView {
  panel: Panel
  x: number
  y: number
  side: Face
}
function indexFaces(s: Space) {
  const faces = [...s.panels.values()].sort((a, b) => faceKey(s, a.cell, a.dir) - faceKey(s, b.cell, b.dir))
  const ports: Panel[] = [],
    drops: Panel[] = [],
    drives: Panel[] = [],
    vents: Panel[] = []
  const sections = new Map<number, EdgeView[]>()
  function insert(panel: Panel, id: number, side: Face) {
    if (id < 0) return
    const { x, y, z } = siteOf(id)
    const key = section(x, y, z)
    let region = sections.get(key)
    if (!region) {
      region = []
      sections.set(key, region)
    }
    region.push({ panel, x, y, side })
  }
  for (const p of faces) {
    insert(p, p.cell, p.dir)
    // Two possible viewpoints on a slab, one physical transfer.
    if (p.dir >= UP) insert(p, adjacent(s, p.cell, p.dir), opposite[p.dir])
    if (
      p.fitting === 'charge' ||
      p.fitting === 'pipe' ||
      p.fitting === 'inlet' ||
      p.fitting === 'outlet' ||
      p.fitting === 'tap'
    )
      ports.push(p)
    if (p.fitting === 'spill') drops.push(p)
    if (p.fitting === 'valve' || p.fitting === 'heat') drives.push(p)
    if (p.fitting === 'valve' || inserts[p.fitting]) vents.push(p)
  }
  return { faces, ports, vents, drops, sections, drives }
}

// Structural transactions replace the entire map. Temperature, flow and
// control diagnostics mutate the same panel without invalidating geometry.
const index = new WeakMap<Space['panels'], ReturnType<typeof indexFaces>>()
export function surfaces(s: Space) {
  let cached = index.get(s.panels)
  if (!cached || cached.faces.length !== s.panels.size) {
    cached = indexFaces(s)
    index.set(s.panels, cached)
  }
  return cached
}
export function visibleFaces(s: Space, z: number, x0: number, y0: number, x1: number, y1: number) {
  const { sections } = surfaces(s)
  const visible: EdgeView[] = []
  for (let y = y0 - (y0 % EDGE); y <= y1; y += EDGE)
    for (let x = x0 - (x0 % EDGE); x <= x1; x += EDGE) {
      const list = sections.get(section(x, y, z))
      if (list) for (const e of list) if (e.x >= x0 && e.x <= x1 && e.y >= y0 && e.y <= y1) visible.push(e)
    }
  return visible
}
