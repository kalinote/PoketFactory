import { createBuilding } from '@/buildings/factory'
import { isBelt } from '@/buildings/guards'
import { canHeatConductTarget, isBeltType, isDragPipeTool } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building, Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { COSTS } from '@/data/buildings'
import { getPressureTier } from '@/simulation/fluid/properties'
import type { DragTool } from '../drag'
import { setBuildingAt } from '../grid'
import { finishPlacement, needsDrain } from '../placement'
import { adjacent, buildingAt, ground, heightOf, siteOf } from '../space/geometry'
import { layout } from '../space/layout'
import { atLevel } from '../space/levels'
import { join, joint, jointDirection, lineFamily } from '../space/lines'
import { unsupported } from '../space/support'
import { direction, planProfile, type Profile, type RouteMode } from './profile'

export interface Order extends Profile {
  cost: number
  changes: Map<number, Building>
  edges: [number, number][]
  revision: number
}
function connector(b: Building, tool: DragTool, side: number) {
  const family = lineFamily(tool)
  if (isPortClosed(b, side) && !isDragPipeTool(b.type)) return false
  if (family === 'belt')
    return (
      isBelt(b) ||
      [
        'splitter',
        'merger',
        'storage',
        'miner',
        'assembler',
        'furnace',
        'smelter',
        'caster',
        'packer',
        'bottler',
        'bridge',
      ].includes(b.type)
    )
  if (family === 'thermal') return canHeatConductTarget(b.type)
  if (b.type === 'pump' || b.type === 'intake') return family === 'low' && b.dir === side
  if (b.type === 'vent' || b.type === 'steam_trap') return family === 'low' && b.dir !== side
  if (b.type === 'valve' && b.dir % 2 !== side % 2) return false
  if (b.type === 'compressor' || b.type === 'regulator') {
    const high = (b.type === 'compressor') === (side === b.dir)
    return b.dir % 2 === side % 2 && (family === 'high') === high
  }
  const tier = getPressureTier(b.type)
  return tier
    ? family === tier
    : [
        'tank_ext',
        'furnace',
        'smelter',
        'chamber_ext',
        'turbine',
        'hydro_turbine',
        'bottler',
        'caster',
        'electrolyzer',
        'membrane',
        'bridge',
      ].includes(b.type)
}

export function prepareOrder(
  game: GameState,
  path: Position[],
  tool: DragTool,
  mode: RouteMode,
  start: number,
  end?: number,
) {
  const w = game.world,
    s = w.space
  const profile = planProfile(game, path, tool, mode, start, end)
  const order: Order = { ...profile, changes: new Map(), edges: [], revision: s.revision, cost: 0 }
  if (profile.error) return order
  const { ids, posts, changes, edges } = order
  const fail = (error: string, id: number) => {
    order.error = error
    order.conflict = siteOf(id)
    return order
  }
  const free = game.runtime.creativeMode
  for (const p of posts.values()) order.cost += p.paid
  const seen = new Set<number>()
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!,
      p = siteOf(id)
    if (seen.has(id)) return fail('路线折回重叠，请分段铺设', id)
    seen.add(id)
    const old = buildingAt(w, id)
    const prev = ids[i - 1],
      next = ids[i + 1]
    const dir =
      next !== undefined
        ? direction(p, siteOf(next))
        : prev !== undefined
          ? direction(siteOf(prev), p)
          : game.runtime.placeDir
    if (prev !== undefined && heightOf(prev) !== p.z) edges.push([prev, id])
    if (!p.z && ground(w).hubTiles.has(p.x + ',' + p.y)) continue
    if (old && old.type !== tool) {
      if (!connector(old, tool, next === undefined ? rotate(dir, 2) : dir))
        return fail('端口类型、方向或压力等级不匹配', id)
      continue
    }
    const b = old ? { ...old } : createBuilding(tool, dir)
    if (!old && !free) order.cost += COSTS[tool]
    if (isBeltType(tool)) {
      if (next !== undefined) b.dir = dir
    } else {
      let mask = b.closedMask ?? 0
      if (!old)
        for (const d of DIRECTIONS) {
          const near = buildingAt(w, adjacent(s, id, d))
          if (near && isDragPipeTool(near.type) && lineFamily(near.type) === lineFamily(tool)) mask |= 1 << d
        }
      for (const to of [prev, next]) {
        if (to === undefined) continue
        const d = jointDirection(id, to) ?? direction(p, siteOf(to))
        if (d < 4) mask &= ~(1 << d)
      }
      b.closedMask = mask
    }
    changes.set(id, b)
  }
  const draft = layout(game, changes)
  for (const [head, post] of posts) draft.world.space.posts.set(head, post)
  for (const [a, b] of edges) if (!join(draft.world.space, a, b)) return fail('坡段接口已被占用', a)
  const bad = unsupported(draft.world)
  if (bad !== null) return fail('跨度或净空不足，请补架或绕行', bad)
  return order
}

export function sameOrder(a: Order, b: Order) {
  return (
    a.revision === b.revision &&
    a.cost === b.cost &&
    !a.error &&
    !b.error &&
    a.ids.length === b.ids.length &&
    a.ids.every((id, i) => id === b.ids[i]) &&
    a.posts.size === b.posts.size &&
    [...a.posts].every(([id, p]) => b.posts.get(id)?.foot === p.foot)
  )
}
// Only new objects and the direction / masks of existing lines are edited.
// A route never replaces a running machine, rewinds time or restores fluid.
export function install(game: GameState, order: Order) {
  const root = atLevel(game, 0),
    w = game.world,
    s = w.space
  const fresh = new Map<number, Building>(),
    adjusted: { id: number; b: Building; dir: Building['dir']; mask?: number }[] = []
  const added = order.edges.filter(([a, b]) => joint(s, a, jointDirection(a, b)!) === undefined)
  for (const [id, b] of order.changes) {
    const old = buildingAt(w, id)
    if (old) {
      adjusted.push({ id, b: old, dir: old.dir, mask: old.closedMask })
      old.dir = b.dir
      old.closedMask = b.closedMask
    } else {
      const { x, y, z } = siteOf(id)
      setBuildingAt(atLevel(game, z), x, y, b)
      fresh.set(id, b)
    }
  }
  for (const [head, p] of order.posts) s.posts.set(head, p)
  for (const [a, b] of added) join(s, a, b)
  s.enabled = true
  const revision = ++s.revision
  const creative = game.runtime.creativeMode
  game.economy.coins -= order.cost
  const last = order.changes.get(order.ids.at(-1)!)
  if (last && isBelt(last)) game.runtime.placeDir = last.dir
  finishPlacement(game)
  return () => {
    if (game.world.space !== s || game.runtime.creativeMode !== creative || s.revision !== revision)
      return false
    for (const [id, b] of fresh) {
      if (buildingAt(root.world, id) !== b || (isBelt(b) && b.item) || needsDrain(root, b)) return false
    }
    for (const { id, b } of adjusted) {
      const expected = order.changes.get(id)!
      if (buildingAt(root.world, id) !== b || b.dir !== expected.dir || b.closedMask !== expected.closedMask)
        return false
    }
    for (const [a, b] of added) {
      s.joints.delete(a * 6 + jointDirection(a, b)!)
      s.joints.delete(b * 6 + jointDirection(b, a)!)
    }
    for (const id of fresh.keys()) {
      const { x, y, z } = siteOf(id)
      setBuildingAt(atLevel(root, z), x, y, null)
    }
    for (const { b, dir, mask } of adjusted) {
      b.dir = dir
      b.closedMask = mask
    }
    for (const head of order.posts.keys()) s.posts.delete(head)
    s.revision++
    game.economy.coins += order.cost
    game.emit({ type: 'demolish' })
    game.emit({ type: 'hud' })
    game.emit({ type: 'save' })
    return true
  }
}
