import { footingLevel } from '../space/surface'
import { MAX_BELT_RISE } from '@/data/scale'
import type { GameState, WorldState } from '@/core/types/game'
import type { Position } from '@/core/types/building'
import type { Post } from '@/core/types/space'
import { isBeltType } from '@/buildings/kinds'
import type { DragTool } from '../drag'
import {
  adjacent,
  planarPortFree,
  buildingAt,
  cellId,
  DOWN,
  ground,
  heightOf,
  lakeCell,
  opposite,
  panelAt,
  siteOf,
  solid,
  UP,
} from '../space/geometry'
import {
  bearing,
  clearJoint,
  flooded,
  endSupport,
  joint,
  jointDirection,
  lineFamily,
  makePost,
  MAX_SPAN,
  postAt,
  REACH,
  spanLimit,
  touchesSpan,
} from '../space/lines'

export type RouteMode = 'auto' | 'bed'
export interface Profile {
  ids: number[]
  posts: Map<number, Post>
  error?: string
  conflict?: Position
}
export const WET_BELT = '普通带不能浸液，改用隧道带或自动支架'
export function failed(error: string, conflict?: Position): Profile {
  return { error, conflict, ids: [], posts: new Map() }
}
export function direction(a: Position, b: Position) {
  return a.x < b.x ? 1 : a.x > b.x ? 3 : a.y < b.y ? 2 : 0
}
function hub(w: WorldState, id: number) {
  const p = siteOf(id)
  return !p.z && ground(w).hubTiles.has(p.x + ',' + p.y)
}
export function column(p: Position, z: number) {
  return cellId(p.x, p.y, z)
}
function levelAt(w: WorldState, p: Position, level: number, bed: boolean, follow = false) {
  const s = w.space
  let id = column(p, level)
  if (!bed) {
    // An exposed post or raised land is an explicit landing. Underground
    // equipment is never an implicit destination of a surface drag.
    if (buildingAt(w, id) || s.posts.has(id) || hub(w, id)) return level
    const post = postAt(s, id)
    if (post !== undefined) return heightOf(post)
    if (follow && level === 0 && !solid(w, id)) return footingLevel(w, p.x, p.y)
  }
  if (solid(w, id)) {
    if (level < 0 && !bed) return level
    while (id >= 0 && solid(w, id)) id = adjacent(s, id, UP)
    return id < 0 ? s.maxZ + 1 : heightOf(id)
  }
  if (!bed) return level
  // Stop on the FIRST reachable bearing surface. Never look through a roof.
  while (id >= 0) {
    if (panelAt(s, id, UP)) return heightOf(id) + 1
    const below = adjacent(s, id, DOWN)
    if (panelAt(s, id, DOWN) || solid(w, below)) break
    if (buildingAt(w, id) || hub(w, id)) return s.maxZ + 1
    id = below
  }
  return heightOf(id)
}

export function needsSpatial(w: WorldState, p: Position, level: number, interior: boolean, mode: RouteMode) {
  if (mode === 'bed' || level !== w.level) return true
  const s = w.space
  if (!s.enabled && !level) return false
  const id = column(p, level),
    b = buildingAt(w, id)
  return (
    !bearing(w, id) ||
    solid(w, id) ||
    flooded(w, id) ||
    postAt(s, id) !== undefined ||
    touchesSpan(w, id) ||
    !!(interior && ((b && !lineFamily(b.type) && b.type !== 'bridge') || hub(w, id))) ||
    !!(s.joints.size && ([0, 1, 2, 3, UP, DOWN] as const).some((d) => joint(s, id, d) !== undefined))
  )
}
function passable(w: WorldState, id: number, tool: DragTool, end: boolean) {
  const s = w.space
  if (solid(w, id)) return false
  const post = postAt(s, id)
  if (post !== undefined && post !== id) return false
  const b = buildingAt(w, id)
  // An existing bridge can carry a straight, level pipe through it.
  // clearStep still excludes shoulders and returns at the bridge itself.
  if (b && !end && b.type !== tool && (b.type !== 'bridge' || isBeltType(tool))) return false
  if (!end && hub(w, id)) return false
  if (tool === 'belt' && flooded(w, id)) return false
  return true
}
function clearStep(w: WorldState, a: number, b: number, tool: DragTool) {
  const s = w.space
  const d = jointDirection(a, b)
  if (d !== undefined) {
    const left = buildingAt(w, a),
      right = buildingAt(w, b)
    // A machine must meet a level pipe or belt at its port.
    if (
      (left && lineFamily(left.type) !== lineFamily(tool)) ||
      (right && lineFamily(right.type) !== lineFamily(tool)) ||
      hub(w, a) ||
      hub(w, b)
    )
      return false
    if ((left && left.type !== tool) || (right && right.type !== tool)) return false
    if ((joint(s, a, d) ?? b) !== b || (joint(s, b, opposite[d]) ?? a) !== a) return false
    return clearJoint(w, a, b, d, tool)
  }
  if (heightOf(a) !== heightOf(b)) return false
  const dir = direction(siteOf(a), siteOf(b))
  if (!planarPortFree(s, a, dir)) return false
  const panel = panelAt(s, a, dir)
  return (
    !panel ||
    (tool === 'heat_pipe' ? panel.fitting === 'heat' : !isBeltType(tool) && panel.fitting === 'pipe')
  )
}

// Stay in the excavation, but bridge short cuts between shelves inside it.
// Only actual landing surfaces can start another span. Skipping the filled
// indices also gives an outer, shallower span priority over nested cuts.
function bridgeBedGaps(w: WorldState, points: Position[], heights: number[], tool: DragTool, level: number) {
  const s = w.space
  const rim = heights.reduce((top, z) => (z <= s.maxZ ? Math.max(top, z) : top), level)
  const supported = (id: number) => solid(w, adjacent(s, id, DOWN)) || panelAt(s, id, DOWN)
  for (let i = 0; i + 2 < points.length; i++) {
    const z = heights[i]!
    if (z >= rim || heights[i + 1]! >= z) continue
    let prev = column(points[i]!, z)
    if (!supported(prev)) continue
    for (let j = i + 1; j < points.length && j - i <= REACH; j++) {
      if (heights[j]! > z) break
      const id = column(points[j]!, z)
      if (!clearStep(w, prev, id, tool)) break
      if (heights[j] === z) {
        if (supported(id)) {
          heights.fill(z, i + 1, j)
          i = j - 1
        }
        break
      }
      if (!passable(w, id, tool, false)) break
      prev = id
    }
  }
}

function followBed(w: WorldState, points: Position[], level: number, tool: DragTool): Profile {
  const ids: number[] = []
  const heights = points.map((p, i) => {
    const endpoint = i === 0 || i === points.length - 1
    if (endpoint && buildingAt(w, column(p, level))) return level
    return levelAt(w, p, level, true)
  })
  // In a one-column gully a descent and an ascent would try to install
  // the same pipe twice. The longer leg owns the shaft. The shorter one
  // returns up its other wall, joining only at the bottom and the rim.
  // Choose a world-coordinate tie break so retracing uses the same sockets.
  const returns = new Set<number>()
  if (!isBeltType(tool)) {
    bridgeBedGaps(w, points, heights, tool, level)
    for (let i = 1; i + 1 < points.length; i++) {
      const left = heights[i - 1]!,
        right = heights[i + 1]!
      if (Math.min(left, right) - heights[i]! <= 1) continue
      const keepLeft =
        left > right || (left === right && column(points[i - 1]!, 0) < column(points[i + 1]!, 0))
      returns.add(keepLeft ? i + 1 : i)
    }
  }
  const blocked = '垂直段受阻，请沿外侧绕开或延长路线'
  const append = (id: number, end = false) => {
    const prev = ids.at(-1)
    if (prev === id) return true
    if (
      !passable(w, id, tool, end) ||
      ids.includes(id) ||
      (prev !== undefined && !clearStep(w, prev, id, tool))
    )
      return false
    ids.push(id)
    return true
  }
  for (const [i, p] of points.entries()) {
    const z = heights[i]!,
      id = column(p, z)
    if (z > w.space.maxZ || solid(w, id) || lakeCell(w, adjacent(w.space, id, DOWN)))
      return failed('此处没有可达的底面', p)
    if (tool === 'belt' && flooded(w, id)) return failed(WET_BELT, p)
    if (i > 0) {
      const from = heights[i - 1]!
      if (Math.abs(z - from) > MAX_BELT_RISE && !returns.has(i)) {
        if (isBeltType(tool))
          return failed(
            '坡度超过 45°，需延长 ' + (Math.abs(z - from) - MAX_BELT_RISE) + ' 格或改用自动支架',
            p,
          )
        // Connect across the lip on a one-level shoulder. The remainder is a
        // clamped riser on the lower side of the ledge, one voxel per hop.
        if (from > z) {
          for (let h = from - 1; h > z; h--) if (!append(column(p, h))) return failed(blocked, p)
        } else {
          for (let h = from + 1; h < z; h++) if (!append(column(points[i - 1]!, h))) return failed(blocked, p)
        }
      }
    }
    if (!append(id, i === 0 || i === points.length - 1)) return failed('底部通路受阻，请检查设备与板件', p)
  }
  return { ids, posts: new Map() }
}

type Anchor = 'bank' | 'post'
interface State {
  prev?: State
  id: number
  anchor?: Anchor
  gap: number
  newPost?: Post
  deviation: number
  count: number
  balance: number
  cost: number
}
function better(a: State, b: State) {
  return (
    (a.deviation - b.deviation ||
      a.count - b.count ||
      a.balance - b.balance ||
      a.cost - b.cost ||
      a.id - b.id) < 0
  )
}
// Dynamic programming over (height, last support kind, unsupported span).
// The number of states per column is bounded by the world height and reach,
// independent of the number of possible arrangements of posts.
export function planProfile(
  game: GameState,
  points: Position[],
  tool: DragTool,
  mode: RouteMode,
  startLevel: number,
  endLevel?: number,
  follow = false,
): Profile {
  const w = game.world,
    s = w.space
  if (!points.length) return failed('请先选择路线')
  if (mode === 'bed') return followBed(w, points, startLevel, tool)
  const last = points.length - 1
  let start = levelAt(w, points[0]!, startLevel, false, follow)
  let end = endLevel ?? levelAt(w, points[last]!, startLevel, false, follow)
  const targetEnd = column(points[last]!, end)
  if (
    endLevel === undefined &&
    start !== startLevel &&
    end === startLevel &&
    !bearing(w, targetEnd) &&
    !buildingAt(w, targetEnd) &&
    !s.posts.has(targetEnd)
  )
    end = start
  if (start > s.maxZ || end > s.maxZ || end < s.minZ) return failed('超出可建高度', points[last])
  if (Math.abs(end - start) > last * MAX_BELT_RISE) {
    if (!isBeltType(tool) && endLevel === undefined) return followBed(w, points, startLevel, tool)
    return failed('坡度超过 45°，还需延长 ' + (Math.abs(end - start) - last) + ' 格', points[last])
  }
  // Canonical scan makes tied support positions independent of drag direction.
  const reverse = column(points[0]!, 0) > column(points[last]!, 0)
  if (reverse) {
    points = [...points].reverse()
    ;[start, end] = [end, start]
  }
  const left = endSupport(w, column(points[0]!, start), last ? column(points[1]!, 0) : undefined)
  const right = last ? endSupport(w, column(points[last]!, end), column(points[last - 1]!, 0)) : undefined
  // Zero height error outranks every detour. On unobstructed drags solve
  // just that profile for support spacing. Only open the full lattice if
  // a column is blocked or the ideal support plan cannot be built.
  const straight = solve(true)
  return straight.error ? solve(false) : straight
  function solve(straightOnly: boolean): Profile {
    let prev: State[] = []
    for (let i = 0; i <= last; i++) {
      const p = points[i]!,
        endpoint = !i || i === last
      const target = last ? Math.floor((2 * (start * (last - i) + end * i) + last) / (2 * last)) : start
      const lower = straightOnly ? target : Math.max(Math.min(start, end), start - i, end - (last - i))
      const upper = straightOnly ? target : Math.min(s.maxZ, start + i, end + last - i)
      const row = new Map<number, State>()
      const byHeight = new Map<number, State[]>()
      for (const r of prev) {
        const z = heightOf(r.id)
        const list = byHeight.get(z) ?? []
        list.push(r)
        byHeight.set(z, list)
      }
      for (let z = lower; z <= upper; z++) {
        const id = column(p, z)
        if (!passable(w, id, tool, endpoint)) continue
        const station = buildingAt(w, id)
        const direct = s.posts.has(id)
          ? 'post'
          : bearing(w, id) || station?.type === 'pump'
            ? 'bank'
            : undefined
        const optional =
          direct || (station && !lineFamily(station.type))
            ? undefined
            : makePost(w, id, true, game.runtime.creativeMode)
        const consider = (old?: State) => {
          const distance = old ? old.gap + 1 : (left?.steps ?? 0)
          const prior = old ? old.anchor : left?.anchor
          const visit = (anchor?: Anchor, post?: Post) => {
            if (anchor && distance > (prior ? spanLimit(prior, anchor) : REACH)) return
            if (!anchor && distance > (prior === 'post' ? MAX_SPAN - 1 : REACH)) return
            if (i === last && !anchor) {
              if (right) {
                if (distance + right.steps > (prior ? spanLimit(prior, right.anchor) : REACH)) return
              } else if (!prior || distance > REACH) return
            }
            const gap = anchor ? 0 : distance,
              origin = anchor ?? prior
            const key = (z * 3 + (origin === 'bank' ? 1 : origin === 'post' ? 2 : 0)) * 8 + gap
            const item: State = {
              id,
              prev: old,
              newPost: post,
              gap,
              anchor: origin,
              deviation: (old?.deviation ?? 0) + Math.abs(target - z),
              count: (old?.count ?? 0) + (post ? 1 : 0),
              balance: (old?.balance ?? 0) + (anchor || i === last ? distance ** 2 : 0),
              cost: (old?.cost ?? 0) + (post?.paid ?? 0),
            }
            const best = row.get(key)
            if (!best || better(item, best)) row.set(key, item)
          }
          visit(direct)
          if (optional) visit('post', optional)
        }
        if (!i) consider()
        else
          for (let h = z - 1; h <= z + 1; h++) {
            const group = byHeight.get(h)
            if (group && clearStep(w, group[0]!.id, id, tool))
              for (const candidate of group) consider(candidate)
          }
      }
      if (!row.size) {
        if (tool === 'belt' && flooded(w, column(p, target))) return failed(WET_BELT, p)
        return failed('净空或支撑不足，请延长路线、补架或绕行', p)
      }
      prev = [...row.values()]
    }
    let best: State | undefined = prev.reduce((a, b) => (better(a, b) ? a : b))
    const ids: number[] = [],
      posts = new Map<number, Post>()
    while (best) {
      ids.push(best.id)
      if (best.newPost) posts.set(best.id, best.newPost)
      best = best.prev
    }
    return { ids: reverse ? ids : ids.reverse(), posts }
  }
}
