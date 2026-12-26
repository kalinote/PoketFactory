import { MAX_BELT_RISE, segmentLength } from '@/data/scale'
import type { BuildingId } from '@/data/buildings'
import type { WorldState } from '@/core/types/game'
import type { Face, Post, Space } from '@/core/types/space'
import { connector, lineFamily } from './socket'
import { isPortClosed } from '@/buildings/masks'
import { isPipeType } from '@/buildings/kinds'
import { DIRECTIONS } from '@/core/directions'
import { AREA } from '@/data/atmosphere'
import {
  adjacent,
  buildingAt,
  cellId,
  cellVolume,
  depositAt,
  planarPortFree,
  DOWN,
  FACES,
  ground,
  heightOf,
  lakeCell,
  liquidAt,
  opposite,
  panelAt,
  siteOf,
  solid,
  UP,
  validCell,
} from './geometry'

export const REACH = 4
export const MAX_SPAN = REACH * 2 - 1

export { lineFamily } from './socket'
export function waterMount(t: string) {
  return !!lineFamily(t)
}
export function flooded(w: WorldState, id: number) {
  return liquidAt(w.space, id) > 1e-8
}
// The upper run sits 1/16 of a storey above the base. A passing
// film below it can wet the housing without flooding the cargo.
export function wetTrack(w: WorldState, id: number) {
  const n = liquidAt(w.space, id)
  return n > 1e-8 && n + depositAt(w.space, id) >= cellVolume(w, id) / 16
}
export function postPrice(height: number) {
  return 3 + height * 2
}
export function postAt(s: Space, id: number) {
  if (!s.posts.size) return
  const z = heightOf(id)
  for (const [head, post] of s.posts)
    if (head % AREA === id % AREA && post.foot <= z && z <= heightOf(head)) return head
  return undefined
}
export function postFoot(w: WorldState, head: number) {
  const s = w.space
  if (!validCell(s, head) || solid(w, head)) return
  const { x, y, z } = siteOf(head)
  for (let h = z; h >= s.minZ; h--) {
    const id = cellId(x, y, h)
    const b = buildingAt(w, id)
    if (b && (id !== head || !lineFamily(b.type))) return
    if (!h && ground(w).hubTiles.has(x + ',' + y)) return
    if (s.posts.size && h < z && s.posts.has(id)) return
    const below = adjacent(s, id, DOWN)
    if (panelAt(s, id, DOWN) || solid(w, below)) {
      if (below >= 0 && lakeCell(w, below) && !panelAt(s, id, DOWN)) return
      return h
    }
  }
  return undefined
}
export function makePost(w: WorldState, id: number, auto: boolean, free: boolean): Post | undefined {
  if (postAt(w.space, id) !== undefined) return
  const foot = postFoot(w, id)
  if (foot === undefined || foot >= heightOf(id)) return
  return { foot, auto, paid: free ? 0 : postPrice(heightOf(id) - foot) }
}

export function joint(s: Space, id: number, d: Face) {
  return s.joints.get(id * 6 + d)
}
export function hasJoint(s: Space, id: number) {
  return !!s.joints.size && FACES.some((d) => joint(s, id, d) !== undefined)
}
export function cutJoints(s: Space, id: number) {
  if (!s.joints.size) return
  // A paired riser shares the shaft occupancy, not the liquid channel.
  // Removing a shaft segment also detaches the return crossing that height.
  let below = joint(s, id, DOWN)
  while (below !== undefined) {
    for (const side of DIRECTIONS) {
      const end = joint(s, below, side)
      if (end === undefined || heightOf(end) <= heightOf(id)) continue
      s.joints.delete(below * 6 + side)
      s.joints.delete(end * 6 + opposite[side])
    }
    below = joint(s, below, DOWN)
  }
  for (const d of FACES) {
    const other = joint(s, id, d)
    if (other === undefined) continue
    s.joints.delete(id * 6 + d)
    s.joints.delete(other * 6 + opposite[d])
  }
}
export function jointDirection(a: number, b: number): Face | undefined {
  const u = siteOf(a),
    v = siteOf(b)
  const dz = Math.abs(u.z - v.z)
  if (!dz || Math.abs(v.x - u.x) + Math.abs(v.y - u.y) > 1) return
  if (u.x === v.x && u.y === v.y) return dz === 1 ? (u.z < v.z ? UP : DOWN) : undefined
  return u.y === v.y ? (u.x < v.x ? 1 : 3) : u.y < v.y ? 2 : 0
}
export function join(s: Space, a: number, b: number) {
  const d = jointDirection(a, b)
  if (d === undefined || !validCell(s, a) || !validCell(s, b)) return false
  const from = joint(s, a, d),
    to = joint(s, b, opposite[d])
  if ((from !== undefined && from !== b) || (to !== undefined && to !== a)) return false
  s.joints.set(a * 6 + d, b)
  s.joints.set(b * 6 + opposite[d], a)
  return true
}
// An uphill line runs above the riser of a step. Its high shoulder must
// be clear of ceilings, equipment and other crossings on the low side.
export function clearJoint(w: WorldState, a: number, b: number, d: Face, planned?: BuildingId) {
  const s = w.space
  if (panelAt(s, a, d) || panelAt(s, b, opposite[d])) return false
  if (d >= UP) return Math.abs(heightOf(a) - heightOf(b)) === 1
  const low = heightOf(a) < heightOf(b) ? a : b
  const high = low === a ? b : a
  const side = low === a ? d : opposite[d]
  const dz = heightOf(high) - heightOf(low)
  // A longer turn can ONLY follow an existing vertical pipe on the
  // inside of a solid bank. Recheck the complete shaft on the finished
  // draft, on edits and on load. No long free jumps or belt shortcuts.
  const kind = planned ?? buildingAt(w, low)?.type
  let cursor = low
  if (dz > 1) {
    if (!kind || !isRiser(kind) || (!planned && buildingAt(w, high)?.type !== kind)) return false
    for (let step = 1; step < dz; step++) {
      const above = adjacent(s, cursor, UP)
      if (
        above < 0 ||
        panelAt(s, cursor, UP) ||
        solid(w, above) ||
        postAt(s, above) !== undefined ||
        !solid(w, adjacent(s, cursor, side)) ||
        joint(s, above, side) !== undefined
      )
        return false
      const owner = buildingAt(w, above)
      if (owner && owner.type !== kind) return false
      if (!planned && (!owner || joint(s, cursor, UP) !== above)) return false
      cursor = above
    }
    if (!solid(w, adjacent(s, cursor, side))) return false
  }
  const shoulder = adjacent(s, cursor, UP)
  if (panelAt(s, cursor, UP) || solid(w, shoulder) || postAt(s, shoulder) !== undefined) return false
  const obstacle = buildingAt(w, shoulder)
  if (
    obstacle &&
    (!kind ||
      !isRiser(kind) ||
      obstacle.type !== kind ||
      joint(s, cursor, UP) !== shoulder ||
      !solid(w, adjacent(s, cursor, side)))
  )
    return false
  // Opposite inclines cannot cross through the same shared corner.
  return joint(s, shoulder, side) !== adjacent(s, high, DOWN)
}
export function validJoint(w: WorldState, a: number, b: number, d: Face) {
  const left = buildingAt(w, a),
    right = buildingAt(w, b)
  if (!left || !right || jointDirection(a, b) !== d || joint(w.space, b, opposite[d]) !== a) return false
  const family = lineFamily(left.type)
  if (!family || family !== lineFamily(right.type)) return false
  if (
    family === 'belt'
      ? d >= UP || Math.abs(heightOf(a) - heightOf(b)) > MAX_BELT_RISE
      : !isRiser(left.type) || !isRiser(right.type)
  )
    return false
  return clearJoint(w, a, b, d)
}
function isRiser(type: string) {
  return type === 'heat_pipe' || isPipeType(type)
}
export function bearing(w: WorldState, id: number) {
  return solid(w, adjacent(w.space, id, DOWN)) || FACES.some((d) => panelAt(w.space, id, d))
}
// Even a new tile on dry ground can close the other end of a span.
export function touchesSpan(w: WorldState, id: number) {
  return DIRECTIONS.some((d) => {
    const near = adjacent(w.space, id, d)
    const b = buildingAt(w, near)
    return b && lineFamily(b.type) && !bearing(w, near)
  })
}
// A vertical run can clamp to the side of the bank. Never treat arbitrary
// air ducts on an unrelated storey as a source of support.
export function onCliff(w: WorldState, id: number) {
  return DIRECTIONS.some((d) => {
    const side = adjacent(w.space, id, d)
    return side >= 0 && solid(w, side)
  })
}
export function spanLimit(a: 'post' | 'bank', b: 'post' | 'bank') {
  return a === 'post' && b === 'post' ? MAX_SPAN : REACH
}

interface Reach {
  via?: number
  origin: number
  steps: number
  anchor: 'post' | 'bank'
}
/** Multi-source expansion over actual horizontal steps. A free end may
 * overhang four tiles. When two fronts meet the whole span is checked,
 * even when both halves would be legal as separate cantilevers. */
export function unsupportedLine(
  w: WorldState,
  cells: Map<number, BuildingId>,
  reach = new Map<number, Reach>(),
) {
  const s = w.space
  const queue: number[] = []
  for (const [id, t] of cells) {
    const anchor = s.posts.has(id) ? 'post' : 'bank'
    const vertical = joint(s, id, UP) !== undefined || joint(s, id, DOWN) !== undefined
    if (anchor === 'bank' && !bearing(w, id) && !(vertical && onCliff(w, id))) continue
    if (!lineFamily(t)) continue
    reach.set(id, { origin: id, steps: 0, anchor })
    queue.push(id)
  }
  // The first unsupported step may attach directly to a grounded terminal.
  // Machine housings cannot relay support to another branch or storey.
  for (const [id, t] of cells) {
    if (reach.has(id)) continue
    const line = buildingAt(w, id)!
    for (const d of DIRECTIONS) {
      if (!planarPortFree(s, id, d) || panelAt(s, id, d) || isPortClosed(line, d)) continue
      const near = adjacent(s, id, d)
      if (near < 0 || cells.has(near)) continue
      const b = buildingAt(w, near)
      if (
        b
          ? !connector(b, t, opposite[d], true)
          : !(
              lineFamily(t) !== 'thermal' &&
              !heightOf(near) &&
              ground(w).hubTiles.has(siteOf(near).x + ',' + siteOf(near).y)
            )
      )
        continue
      if (t === 'steam_trap' && line.dir === d) continue
      reach.set(id, { origin: near, via: near, steps: 1, anchor: 'bank' })
      queue.push(id)
      break
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!,
      r = reach.get(id)!
    const family = lineFamily(cells.get(id)!)
    for (const d of DIRECTIONS) {
      const link = joint(s, id, d)
      if (link === undefined && (!planarPortFree(s, id, d) || panelAt(s, id, d))) continue
      const next = link ?? adjacent(s, id, d),
        t = cells.get(next)
      if (!t || lineFamily(t) !== family) continue
      const a = buildingAt(w, id),
        b = buildingAt(w, next)
      if (
        link === undefined &&
        ((family === 'belt' && a && b && a.dir !== d && b.dir !== opposite[d]) ||
          (a && isPortClosed(a, d)) ||
          (b && isPortClosed(b, opposite[d])) ||
          (a?.type === 'valve' && a.dir % 2 !== d % 2) ||
          (b?.type === 'valve' && b.dir % 2 !== d % 2) ||
          (a?.type === 'steam_trap' && a.dir === d) ||
          (b?.type === 'steam_trap' && b.dir === opposite[d]))
      )
        continue
      const other = reach.get(next)
      if (!other) {
        if (r.steps >= REACH) continue
        reach.set(next, { ...r, via: id, steps: r.steps + 1 })
        queue.push(next)
      } else if (other.origin !== r.origin && other.steps + 1 + r.steps > spanLimit(r.anchor, other.anchor))
        return id
    }
  }
  for (const id of cells.keys()) if (!reach.has(id)) return id
  return null
}

// When a drag extends an existing cantilever, retain the measured
// distance to its support. Never count the starting tile as a new anchor
// or borrow a span through the very path that is about to be rebuilt.
export function endSupport(w: WorldState, id: number, inward?: number) {
  const b = buildingAt(w, id)
  if (!b || !lineFamily(b.type) || w.space.posts.has(id) || bearing(w, id)) return
  const cells = new Map<number, BuildingId>()
  for (const plane of [ground(w), ...w.space.levels.values()]) {
    for (const [y, row] of plane.grid.entries()) {
      for (const [x, part] of row.entries()) {
        if (part && lineFamily(part.type)) cells.set(cellId(x, y, plane.level), part.type)
      }
    }
  }
  const reach = new Map<number, Reach>()
  unsupportedLine(w, cells, reach)
  const found = reach.get(id)
  if (found?.via !== undefined && inward !== undefined && found.via % AREA === inward % AREA) return
  return found
}

// A bidirectional pair is a single segment. Visit it from the lower
// cell once, independent of drag direction or which deck is visible.
export function* inclines(s: Space) {
  for (const [key, to] of s.joints) {
    const from = Math.floor(key / 6)
    if (heightOf(from) < heightOf(to)) yield { from, to, dir: (key % 6) as Face }
  }
}

// Consecutive centre lines. Distinct riser cells are counted once. A
// long return represented by a single joint has one sloping shoulder.
export function pathMetrics(s: Space, ids: readonly number[]) {
  let length = 0,
    vertical = 0,
    slopes = 0
  for (let i = 1; i < ids.length; i++) {
    const a = siteOf(ids[i - 1]!),
      b = siteOf(ids[i]!)
    const horizontal = Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
    const dz = Math.abs(b.z - a.z)
    if (!horizontal) {
      length += dz * segmentLength(s, UP, 1)
      vertical += dz
    } else {
      length += segmentLength(s, 1, dz, horizontal - 1)
      if (dz) {
        slopes++
        vertical += dz - 1
      }
    }
  }
  return { length, slopes, vertical }
}
