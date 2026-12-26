import type { BuildingId } from '@/data/buildings'
import type { Face } from '@/core/types/space'
import { lineFamily, postFoot, unsupportedLine, validJoint } from './lines'
import type { WorldState } from '@/core/types/game'
import type { Panel } from '@/core/types/space'
import { adjacent, DOWN, FACES, cellId, ground, heightOf, panelAt, siteOf, solid } from './geometry'

/** A machine needs an underlying block, a floor or a bracket on a supported
 * wall. Brackets let the same panels carry a vertical pipe or exchanger. */
export function supportedAt(w: WorldState, id: number, pump = false) {
  const s = w.space
  // A pump has a mounting frame and a one-cell dip tube. It stays
  // mounted when the intake runs dry. A floor still blocks the tube.
  if (
    pump &&
    (s.hydrology?.beds.has(id) ||
      (heightOf(id) === 0 && FACES.some((d) => d < 4 && solid(w, adjacent(s, adjacent(s, id, DOWN), d)))))
  )
    return true
  const foot = adjacent(s, id, DOWN)
  if (foot === -1 || solid(w, foot)) return true
  for (const d of FACES) if (panelAt(s, id, d)) return true
  return false
}

// Two structural faces must share an edge. Diagonally touching corners are
// not enough for a bridge. Negative elevations use the same lattice.
function edges(p: Panel) {
  const { x, y, z } = siteOf(p.cell)
  const dir = p.dir
  const origin = [x + Number(dir === 1), y + Number(dir === 2), z + Number(dir === 4)]
  const u = dir === 1 || dir === 3 ? 1 : 0
  const v = dir < 4 ? 2 : 1
  const move = (axis: number) => {
    const point = origin.slice()
    point[axis] = (point[axis] ?? 0) + 1
    return point
  }
  return [origin + ':' + u, origin + ':' + v, move(u) + ':' + v, move(v) + ':' + u]
}
// A slab cannot hold itself up through the new fill resting on it.
// Only bedrock, existing terrain and posts rooted in that terrain are anchors.
function foundation(w: WorldState, id: number) {
  while (id >= 0) {
    if (!solid(w, id)) return false
    if (heightOf(id) < 0 || (!w.space.changed.has(id) && !w.space.replacedRocks?.has(id))) return true
    id = adjacent(w.space, id, DOWN)
  }
  return true
}
function anchored(w: WorldState, p: Panel) {
  const other = adjacent(w.space, p.cell, p.dir)
  if (foundation(w, p.cell) || (other >= 0 && foundation(w, other))) return true
  if (p.dir === DOWN && other < 0) return true
  if (p.dir >= 4) return false
  for (const id of [p.cell, other]) {
    if (id < 0) continue
    if (foundation(w, adjacent(w.space, id, DOWN))) return true
    // The sides of a cut through rock can carry the lintel above a sluice.
    if (heightOf(id) < 0)
      for (const d of FACES) {
        if (d >= 4 || d % 2 === p.dir % 2) continue
        const side = adjacent(w.space, id, d)
        if (side >= 0 && solid(w, side)) return true
      }
  }
  return false
}

export function unsupported(w: WorldState) {
  const panels = w.space.panels
  const attached = new Set<number>(),
    links = new Map<string, number[]>()
  for (const [key, p] of panels) {
    if (anchored(w, p)) attached.add(key)
    for (const edge of edges(p)) {
      const list = links.get(edge)
      if (list) list.push(key)
      else links.set(edge, [key])
    }
  }
  // Set iteration visits appended ids without recursion even on tall shells.
  for (const key of attached) {
    const panel = panels.get(key)
    if (!panel) continue
    for (const edge of edges(panel)) for (const next of links.get(edge) ?? []) attached.add(next)
  }
  for (const [k, p] of panels) if (!attached.has(k)) return p.cell
  // Newly placed soil above ground must in turn reach a supported foundation.
  for (const id of w.space.changed)
    if (heightOf(id) >= 0 && solid(w, id)) {
      let below = id
      while (below >= 0 && heightOf(below) >= 0 && solid(w, below)) {
        if (panelAt(w.space, below, DOWN)) break
        below = adjacent(w.space, below, DOWN)
      }
      if (below >= 0 && !solid(w, below)) return id
    }
  const s = w.space
  for (const [id, p] of s.posts) if (postFoot(w, id) !== p.foot || p.foot >= heightOf(id)) return id
  for (const [key, to] of s.joints) {
    const id = Math.floor(key / 6)
    if (!validJoint(w, id, to, (key % 6) as Face)) return id
  }
  const lines = new Map<number, BuildingId>()
  let suspended = false
  for (const level of [ground(w), ...w.space.levels.values()]) {
    for (const [y, row] of level.grid.entries())
      for (const [x, b] of row.entries()) {
        if (!b || b.type === 'placeholder') continue
        const id = cellId(x, y, level.level)
        if (lineFamily(b.type)) {
          lines.set(id, b.type)
          if (!supportedAt(w, id)) suspended = true
        } else if (!supportedAt(w, id, b.type === 'pump')) return id
      }
  }
  return suspended ? unsupportedLine(w, lines) : null
}
