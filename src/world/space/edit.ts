import { makePost } from './lines'
import type { GameState, WorldState } from '@/core/types/game'
import type { Face, Fitting, Panel, Plate, Space } from '@/core/types/space'
import { panelPrice, plates } from '@/data/structure'
import { readAir, airStock, setAirStock, storeAir } from '@/simulation/environment/air'
import { mixedTemperature } from '@/simulation/thermal/physics'
import {
  inside,
  adjacent,
  buildingAt,
  cellId,
  faceKey,
  FACES,
  gasVolume,
  ground,
  lakeCell,
  siteOf,
  solid,
  terrain,
  validCell,
  liquidAt,
} from './geometry'
import { unsupported } from './support'
import { getOre, isHub } from '../grid'
import { atLevel } from './levels'

export type FaceEdit = {
  action: 'panel'
  cell: number
  dir: Face
  material: Plate
  fitting: Fitting
  height?: number
  span?: number
  opening?: number
  thickness?: number
}
export type Edit =
  | FaceEdit
  | { action: 'post' | 'unpost'; cell: number }
  | { action: 'remove'; cell: number; dir: Face }
  | { action: 'dig' | 'fill'; cell: number }
export type EditResult =
  | { ok: false; reason: string; cell?: number }
  | { ok: true; cost: number; count: number; undo?: () => boolean; draft?: WorldState }

export function shell(
  from: number,
  width: number,
  depth: number,
  layers: number,
  material: Plate = 'iron',
): FaceEdit[] {
  const edits: FaceEdit[] = []
  const { x, y, z } = siteOf(from)
  if (
    ![width, depth, layers].every((d) => Number.isSafeInteger(d) && d > 0) ||
    !inside({ minZ: -32, maxZ: 32 }, { x: x + width - 1, y: y + depth - 1, z: z + layers - 1 })
  )
    throw RangeError('轮廓越界')
  for (let k = 0; k < layers; k++)
    for (let j = 0; j < depth; j++)
      for (let i = 0; i < width; i++) {
        const cell = cellId(x + i, y + j, z + k)
        const side = [j === 0, i === width - 1, j === depth - 1, i === 0, k === layers - 1, k === 0]
        for (const dir of FACES)
          if (side[dir]) edits.push({ action: 'panel', cell, dir, material, fitting: 'wall' })
      }
  return edits
}

// Displace the parcel before taking its volume away. Never silently vent
// through a closed panel or reset a new underground cavity to atmospheric gas.
function displace(game: GameState, id: number) {
  const w = game.world,
    s = w.space,
    air = readAir(game, id)
  if (!air.amountSL) return true
  for (const d of FACES) {
    const other = adjacent(s, id, d)
    if (other < 0 || s.panels.has(faceKey(s, id, d)) || gasVolume(w, other) < 1e-6) continue
    const to = readAir(game, other)
    if (air.space.room !== to.space.room) continue
    const added = airStock(air),
      stock = airStock(to)
    const temp = mixedTemperature(to.temp, stock, air.temp, added, 1)
    for (const k in added) stock[k] = (stock[k] ?? 0) + (added[k] ?? 0)
    setAirStock(game, other, stock, temp)
    return true
  }
  return false
}

function blockReason(g: GameState, id: number) {
  const w = g.world
  const { x, y, z } = siteOf(id)
  if (buildingAt(w, id) || (!z && (isHub(g, x, y) || getOre(g, x, y)))) return '已有设备、矿脉或交易中心'
  if (lakeCell(w, id) || (!w.space.hydrology && !z && terrain(w, id) === 'water'))
    return '天然水域受保护，可在岸边挖渠'
  if (z === -1 && (isHub(g, x, y) || getOre(g, x, y))) return '请保留交易中心与矿脉的基础'
  return ''
}

function updateBlock(g: GameState, id: number, fill: boolean) {
  const w = g.world,
    s = w.space
  const reason = blockReason(g, id)
  if (reason) return reason
  if (fill) {
    if (s.deposits.has(id)) return '先移除固体沉积再回填'
    if (liquidAt(s, id) > 0) return '先排空液体再回填'
    for (const d of FACES) {
      const p = s.panels.get(faceKey(s, id, d))
      if (p && p.fitting !== 'wall') return '请先拆除或封闭相邻接口'
    }
    if (!displace(g, id)) return '密闭气体无法排出，请先开孔'
    w.media.delete(id)
    s.ledger.filled++
  } else {
    if (!w.media.has(id)) storeAir(g, id, 0, {}, 25)
    s.ledger.excavated++
  }
  if (!s.changed.delete(id)) s.changed.add(id)
  return ''
}

// Recovered plates leave the simulation with their sensible heat.
// Material replacement introduces a fresh slab at the construction datum,
// while turning a valve or fitting a socket leaves the actual plate in place.
function retirePlate(s: Space, p: Panel) {
  const excess = plates[p.material].capacity * p.thickness * (p.temp - 25)
  if (excess > 0) s.ledger.heatOut += excess
  else s.ledger.heatIn -= excess
}

function orientationEqual(a: Panel, b: Panel) {
  return (
    a.material === b.material &&
    a.fitting === b.fitting &&
    a.thickness === b.thickness &&
    a.height === b.height &&
    (a.span ?? 0) === (b.span ?? 0) &&
    a.opening === b.opening &&
    (a.cell === b.cell || a.fitting === 'wall' || a.fitting === 'valve' || a.fitting === 'pipe')
  )
}

/** A batch validates on detached maps. Only explicit edits participate in undo.
 * A later edit or time step cannot use undo to move old parcels back in time. */
export function editSpace(game: GameState, edits: readonly Edit[], preview = false): EditResult {
  const root = ground(game.world),
    s = root.space
  const space: Space = {
    ...s,
    enabled: true,
    panels: new Map(s.panels),
    posts: new Map(s.posts),
    changed: new Set(s.changed),
    ledger: { ...s.ledger },
  }
  const world: WorldState = { ...root, space, media: new Map(root.media) }
  const draft = { ...atLevel(game, 0), world }
  let cost = 0
  let count = 0
  const fail = (reason: string, cell?: number): EditResult => ({ ok: false, reason, cell })
  for (const e of edits) {
    const id = e.cell
    if (!validCell(space, id)) return fail('超出地图范围', id)
    if (e.action === 'post' || e.action === 'unpost') {
      if (e.action === 'post') {
        const post = makePost(world, id, false, game.runtime.creativeMode)
        if (!post) return fail('支架需有落脚面，柱身不能穿过设备或楼板', id)
        space.posts.set(id, post)
        cost += post.paid
      } else {
        const post = space.posts.get(id)
        if (!post) continue
        if (!game.runtime.creativeMode) cost -= post.paid
        space.posts.delete(id)
      }
      count++
      continue
    }
    if (e.action === 'dig' || e.action === 'fill') {
      const fill = e.action === 'fill'
      if (solid(world, id) === fill) continue
      const reason = updateBlock(draft, id, fill)
      if (reason) return fail(reason, id)
      if (!game.runtime.creativeMode) cost++
      count++
      continue
    }
    if (!('dir' in e)) continue
    const key = faceKey(space, id, e.dir)
    const old = space.panels.get(key)
    if (e.action === 'remove') {
      if (!old) continue
      retirePlate(space, old)
      space.panels.delete(key)
    } else {
      const other = adjacent(space, id, e.dir)
      if (solid(world, id) && solid(world, other)) return fail('请先挖出空间', id)
      if (
        e.fitting !== 'wall' &&
        (solid(world, id) || solid(world, other)) &&
        !(e.fitting === 'valve' && lakeCell(world, other))
      )
        return fail('接口两侧需要可用空间', id)
      const { cell, dir, material, fitting, height = 0.05, span = 0, opening = 1, thickness = 1 } = e
      if (!(
        height >= 0 &&
        height <= 1 &&
        span >= 0 &&
        span <= 1 &&
        opening >= 0 &&
        opening <= 1 &&
        thickness >= 0.25 &&
        thickness <= 4
      ))
        return fail('板材参数超出范围', id)
      const paid = game.runtime.creativeMode ? 0 : panelPrice(material, fitting, thickness)
      const sameSlab = old && old.material === material && old.thickness === thickness
      if (old && !sameSlab) retirePlate(space, old)
      const p: Panel = {
        cell,
        dir,
        material,
        fitting,
        height,
        span: dir < 4 && span ? span : undefined,
        opening,
        thickness,
        paid,
        temp: sameSlab ? old.temp : 25,
      }
      if (old && orientationEqual(old, p)) continue
      if (!game.runtime.creativeMode) cost += paid
      space.panels.set(key, p)
    }
    if (old && !game.runtime.creativeMode) cost -= old.paid
    count++
  }

  if (!count) return { ok: true, cost: 0, count }
  if (cost > game.economy.coins) return fail('资金不足，需要 $' + cost)
  const floating = unsupported(world)
  if (floating !== null)
    return fail(
      buildingAt(world, floating) ? '这里支撑着设备，请先架设支撑' : '结构缺少支撑，请接地或连接已有板材',
      floating,
    )
  if (preview) return { ok: true, cost, count, draft: world }
  // Preserve identity for all machinery projections.
  const previous = {
    enabled: s.enabled,
    panels: s.panels,
    posts: s.posts,
    changed: s.changed,
    ledger: { ...s.ledger },
    media: new Map(root.media),
  }
  space.revision++
  // Meters may be sampled across several consecutive valve adjustments.
  space.ledger = Object.assign(s.ledger, space.ledger)
  Object.assign(s, space)
  root.media.clear()
  for (const [id, p] of world.media) root.media.set(id, p)
  game.economy.coins -= cost
  const balance = game.economy.coins
  const revision = s.revision,
    time = s.elapsed,
    creative = game.runtime.creativeMode
  game.emit({ type: 'terrain' })
  game.emit({ type: 'save' })
  game.emit({ type: 'hud' })
  const undo = () => {
    if (
      game.world.space !== s ||
      s.revision !== revision ||
      s.elapsed !== time ||
      game.economy.coins !== balance ||
      creative !== game.runtime.creativeMode
    )
      return false
    s.enabled = previous.enabled
    s.panels = previous.panels
    s.posts = previous.posts
    s.changed = previous.changed
    Object.assign(s.ledger, previous.ledger)
    root.media.clear()
    for (const [id, p] of previous.media) root.media.set(id, p)
    s.revision++
    game.economy.coins += cost
    game.emit({ type: 'terrain' })
    game.emit({ type: 'save' })
    game.emit({ type: 'hud' })
    return true
  }
  return { ok: true, cost, count, undo }
}
