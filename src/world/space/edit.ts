import { screenLoad } from '@/world/space/links'
import { inserts, validInsert } from '@/data/interfaces'
import { invalidatePartitions } from './compartments'
import { makePost, postAt } from './lines'
import { displaceFill, invalidateFlow } from './displacement'
import type { GameState, WorldState } from '@/core/types/game'
import type { Face, Fitting, Panel, Plate, Space } from '@/core/types/space'
import { panelPrice, plateCapacity } from '@/data/structure'
import { storeAir } from '@/simulation/environment/air'
import {
  inside,
  adjacent,
  buildingAt,
  cellId,
  faceKey,
  FACES,
  ground,
  lakeCell,
  siteOf,
  solid,
  terrain,
  validCell,
} from './geometry'
import { refreshTerraces } from './surface'
import { unsupported } from './support'
import { keyOf } from '../grid'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { atLevel } from './levels'

export type FaceEdit = {
  action: 'panel'
  cell: number
  dir: Face
  material: Plate
  fitting: Fitting
  height?: number
  span?: number
  pore?: number
  porosity?: number
  opening?: number
  thickness?: number
}
export type Edit =
  | FaceEdit
  | { action: 'post' | 'unpost'; cell: number }
  | { action: 'remove'; cell: number; dir: Face }
  | { action: 'dig' | 'fill'; cell: number }
export type EditResult =
  | { ok: false; reason: string; cell?: number; blocked?: Map<number, string> }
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

/** Identical occupancy checks for a highlighted voxel and its transaction.
 * Support is checked against the completed batch, including bridges. */
export function blockReason(w: WorldState, id: number, fill: boolean) {
  const base = ground(w),
    s = w.space
  const { x, y, z } = siteOf(id)
  if (buildingAt(w, id)) return '已有设备，请先移开'
  if (z === 0 || z === -1) {
    const key = keyOf(x, y)
    if (base.hubTiles.has(key) || base.ores[key]) return '请保留交易中心与矿脉的基础'
    if (lakeCell(w, id) || (!s.hydrology && !z && terrain(w, id) === 'water'))
      return '旧水域需先升级为有限库存'
  }
  if (fill) {
    if (s.grains.has(id)) return '先清除悬浮物或冲洗滤网'
    if (s.deposits.has(id)) return '先移除固体沉积再填充'
    if (postAt(s, id) !== undefined) return '不能掩埋支架'
    if (s.panels.size)
      for (const d of FACES) {
        const p = s.panels.get(faceKey(s, id, d))
        if (p && p.fitting !== 'wall') return '请先拆除或封闭相邻接口'
      }
  }
  return ''
}

function updateBlock(g: GameState, id: number, fill: boolean) {
  const w = g.world,
    s = w.space
  const reason = blockReason(w, id, fill)
  if (reason) return reason
  if (fill) s.ledger.filled++
  else {
    if (!w.media.has(id)) storeAir(g, id, 0, {}, 25)
    s.ledger.excavated++
  }
  if (siteOf(id).z === 0 && terrain(w, id) === 'rock') {
    if (fill) (s.replacedRocks ??= new Set()).add(id)
    else s.replacedRocks?.delete(id)
  }
  if (!s.changed.delete(id)) s.changed.add(id)
  return ''
}

// Recovered plates leave the simulation with their sensible heat.
// Material replacement introduces a fresh slab at the construction datum,
// while turning a valve or fitting a socket leaves the actual plate in place.
function retirePlate(s: Space, p: Panel) {
  const excess = plateCapacity(s.scale, p) * (p.temp - 25)
  if (excess > 0) s.ledger.heatOut += excess
  else s.ledger.heatIn -= excess
}

function orientationEqual(a: Panel, b: Panel) {
  return (
    a.material === b.material &&
    a.fitting === b.fitting &&
    a.thickness === b.thickness &&
    a.height === b.height &&
    a.pore === b.pore &&
    a.porosity === b.porosity &&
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
    grains: new Map(s.grains),
    posts: new Map(s.posts),
    changed: new Set(s.changed),
    replacedRocks: s.replacedRocks && new Set(s.replacedRocks),
    ledger: { ...s.ledger },
  }
  const world: WorldState = { ...root, space, media: new Map(root.media) }
  const draft = { ...atLevel(game, 0), world }
  let cost = 0
  let count = 0
  const fail = (reason: string, cell?: number): EditResult => ({ ok: false, reason, cell })
  const touched = new Set<number>(),
    fills = new Set<number>()
  const blocks = new Map<number, 'fill' | 'dig'>()
  for (const e of edits) {
    if (!validCell(space, e.cell)) return fail('超出地图范围', e.cell)
    if (e.action !== 'fill' && e.action !== 'dig') continue
    const old = blocks.get(e.cell)
    if (old && old !== e.action) return fail('不能同时挖掘和填充同一个地块', e.cell)
    blocks.set(e.cell, e.action)
    if (e.action !== 'fill' || solid(world, e.cell)) continue
    const reason = blockReason(world, e.cell, true)
    if (reason) return fail(reason, e.cell)
    fills.add(e.cell)
  }
  if (fills.size) {
    space.liquids = new Map(s.liquids)
    const blocked = displaceFill(draft, fills, touched)
    if (blocked.size) {
      const [cell, reason] = blocked.entries().next().value!
      return { ok: false, cell, reason, blocked }
    }
  }
  for (const e of edits) {
    const id = e.cell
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
      touched.add(id)
      const reason = updateBlock(draft, id, fill)
      if (reason) return fail(reason, id)
      if (!game.runtime.creativeMode) cost++
      count++
      continue
    }
    if (!('dir' in e)) continue
    const key = faceKey(space, id, e.dir)
    const old = space.panels.get(key)
    // A screen occupies its upstream cell. Dismantling releases the
    // captured volume in place, even in a full compartment.
    if (old && inserts[old.fitting]?.screen && (e.action === 'remove' || e.fitting !== old.fitting)) {
      for (const side of [id, adjacent(space, id, e.dir)]) {
        const list = space.grains.get(side)
        if (list)
          space.grains.set(
            side,
            list.map((a) => (a.face === key ? { ...a, face: undefined } : a)),
          )
      }
    }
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
      const { material, fitting, opening = 1, thickness = 1 } = e
      if (fitting === 'charge' && e.dir >= 4) return fail('请从料床内侧选墙安装穿板料口', id)
      if (fitting === 'riser' && e.dir < 4) return fail('请装在层间顶面或底面', id)
      if (fitting === 'spill' && e.dir === 4) return fail('请从上层底面或侧面安装降液口', id)
      const sameFace =
        old && fitting === old.fitting && (inserts[fitting] || fitting === 'valve' || fitting === 'wall')
      const { cell, dir } = sameFace ? old : e
      const insert = inserts[fitting]
      const {
        height = insert ? (insert.pore ? 0.5 : 0.875) : 0.05,
        span = insert ? (insert.pore ? 1 : 0.25) : 0,
      } = e
      if (insert && dir < 4 && !span) return fail('开口高度需要大于零', id)
      if (insert && !validInsert(e)) return fail('检查孔径和开孔率', id)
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
        span: fitting !== 'spill' && dir < 4 && span ? span : undefined,
        ...(insert
          ? {
              porosity: e.porosity ?? insert.porosity,
              pore: e.pore ?? insert.pore,
              clog: sameFace ? old.clog : undefined,
            }
          : {}),
        opening,
        thickness,
        paid,
        temp: sameSlab ? old.temp : 25,
      }
      if (sameSlab && old.fitting === fitting && old.cell === cell) {
        if (old.control && (!old.control.manual || old.control.logic)) p.opening = old.opening
        p.sensorTag = old.sensorTag
        p.control = old.control
        p.driveRatio = old.driveRatio
      }
      if (old && orientationEqual(old, p)) continue
      if (insert?.screen) screenLoad(space, p)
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
  invalidateFlow(space, touched)
  refreshTerraces(root, world, blocks.keys())
  if (preview) return { ok: true, cost, count, draft: world }
  // Preserve identity for all machinery projections.
  const previous = {
    chemistry: s.chemistry,
    process: s.process,
    enabled: s.enabled,
    flows: s.flows,
    currents: s.currents,
    momentum: s.momentum,
    phaseLimit: s.phaseLimit,
    phaseRates: s.phaseRates,
    liquids: s.liquids,
    grains: s.grains,
    panels: s.panels,
    posts: s.posts,
    changed: s.changed,
    replacedRocks: s.replacedRocks,
    ledger: { ...s.ledger },
    media: new Map(root.media),
  }
  if (s.chemistry && solid(world, s.chemistry.cell)) space.chemistry = undefined
  if (s.process) {
    const m = s.process
    // Any structural change at the boundary requires a fresh baseline.
    // Adjusting an existing valve, hole or weir preserves the window.
    if (
      edits.some((e) => {
        if (!m.cells.includes(e.cell) && !('dir' in e && m.cells.includes(adjacent(s, e.cell, e.dir))))
          return false
        if (e.action !== 'panel') return true
        const key = faceKey(s, e.cell, e.dir),
          old = s.panels.get(key),
          p = space.panels.get(key)
        return !p || old?.fitting !== p.fitting || old.cell !== p.cell
      })
    )
      space.process = undefined
  }
  space.revision++
  // Meters may be sampled across several consecutive valve adjustments.
  space.ledger = Object.assign(s.ledger, space.ledger)
  Object.assign(s, space)
  root.media.clear()
  for (const [id, p] of world.media) root.media.set(id, p)
  game.economy.coins -= cost
  const changedCells = new Set(edits.map((e) => e.cell))
  invalidatePartitions(s, changedCells)
  const driveFloors = new Set<number>()
  for (const e of edits)
    if ('dir' in e) {
      const p = previous.panels.get(faceKey(s, e.cell, e.dir))
      if (p?.control) driveFloors.add(siteOf(p.cell).z)
    }
  for (const z of driveFloors) recomputePowerGrid(atLevel(game, z))
  const balance = game.economy.coins
  const revision = s.revision,
    time = s.elapsed,
    creative = game.runtime.creativeMode
  game.emit({ type: 'terrain', cells: changedCells })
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
    const { ledger, media, ...maps } = previous
    Object.assign(s, maps)
    Object.assign(s.ledger, ledger)
    root.media.clear()
    for (const [id, p] of media) root.media.set(id, p)
    s.revision++
    invalidatePartitions(s, changedCells)
    game.economy.coins += cost
    for (const z of driveFloors) recomputePowerGrid(atLevel(game, z))
    game.emit({ type: 'terrain', cells: changedCells })
    game.emit({ type: 'save' })
    game.emit({ type: 'hud' })
    return true
  }
  return { ok: true, cost, count, undo }
}
