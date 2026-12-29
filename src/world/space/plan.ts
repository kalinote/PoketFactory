import type { Position } from '@/core/types/building'
import type { WorldState } from '@/core/types/game'
import type { Face, Plate, Fitting } from '@/core/types/space'
import { buildingAt, cellId, DOWN, FACES, faceKey, inside, panelAt, solid, UP } from './geometry'
import { terrainColumn } from './surface'
import type { WallEdge } from './stroke'
import { blockReason, type Edit } from './edit'
import { lineFamily } from './lines'

export type EarthTool = 'dig' | 'fill'
export type PartTool = 'post' | 'floor' | 'roof' | 'wall' | 'rim' | 'panel' | 'remove'
export type Construction = EarthTool | PartTool
export interface Work {
  trace?: readonly WallEdge[]
  start: Position
  end: Position
  tool: Construction
  level: number
  layers: number
  target: number
  toHeight?: boolean
  follow?: boolean
  dir: Face
  thickness: number
  material: Plate
  opening: number
  span: number
  pore?: number
  porosity?: number
  height: number
  fitting: Fitting
}
export function isEarth(tool: string): tool is EarthTool {
  return tool === 'dig' || tool === 'fill'
}
export function rectangle(a: Position, b: Position) {
  return {
    left: Math.min(a.x, b.x),
    right: Math.max(a.x, b.x),
    top: Math.min(a.y, b.y),
    bottom: Math.max(a.y, b.y),
  }
}

/** Only produce atomic commands. The same list drives the price, geometry
 * overlay, risk analysis and final transaction. Never tunnel past a void. */
export function plan(w: WorldState, job: Work) {
  const { tool, start, end, level, layers, target, material, thickness, opening, span, height, fitting } = job
  const { left, right, top, bottom } = rectangle(start, end)
  const s = w.space
  const edits: Edit[] = []
  const blocked = new Map<number, string>(),
    skipped = new Set<number>()
  const keys = new Set<number>()
  const result = { edits, blocked, skipped }
  if (
    !inside(s, { ...start, z: level }) ||
    !inside(s, { ...end, z: level }) ||
    !Number.isInteger(layers) ||
    layers < 1 ||
    layers > s.maxZ - s.minZ + 1 ||
    !Number.isInteger(target)
  ) {
    blocked.set(-1, '选区越界，请缩小范围')
    return result
  }
  function plate(id: number, dir: Face) {
    const key = faceKey(s, id, dir)
    if (keys.has(key)) return
    keys.add(key)
    if (tool === 'remove') edits.push({ action: 'remove', cell: id, dir })
    else if (tool === 'panel')
      edits.push({
        action: 'panel',
        cell: id,
        dir,
        material,
        thickness,
        fitting,
        opening,
        span,
        height,
        pore: job.pore,
        porosity: job.porosity,
      })
    else if (!s.panels.has(key))
      edits.push({ action: 'panel', cell: id, dir, material, thickness, fitting: 'wall' })
    else skipped.add(id)
  }
  function earth(x: number, y: number) {
    const id = cellId(x, y, level)
    const c = terrainColumn(w, x, y, job.follow ?? level === 0, false, level)
    const fill = tool === 'fill'
    const n = !fill && job.toHeight ? c.bed - target : layers
    if (n < 1) {
      skipped.add(id)
      return
    }
    if (fill && c.cut) {
      blocked.set(id, '请切到要填充的空间')
      return
    }
    if (c.cap) {
      blocked.set(c.cap.cell, '板材挡住施工，请先拆板')
      return
    }
    const unit = !fill && !c.cut && buildingAt(w, c.floor)
    if (
      unit &&
      !lineFamily(unit.type) &&
      unit.type !== 'pump' &&
      !FACES.some((d) => panelAt(s, c.floor, d))
    ) {
      blocked.set(c.floor, '已有设备，请移开或保留基础')
      return
    }
    if (!fill && s.deposits.has(c.floor)) {
      blocked.set(c.floor, '请先移走坑底沉积')
      return
    }
    if (c.bed + (fill ? n : -n) < s.minZ || c.bed + (fill ? n : -n) > s.maxZ + 1) {
      blocked.set(id, '超出世界高度，请减少层数')
      return
    }
    const first = edits.length
    for (let i = 0; i < n; i++) {
      const z = c.bed + (fill ? i : -1 - i)
      const cell = cellId(x, y, z)
      if (solid(w, cell) === fill) {
        edits.length = first
        blocked.set(cell, fill ? '上方被占用，请减少层数' : '下方有空洞，请减少深度')
        return
      }
      if (s.panels.size && panelAt(s, cell, fill ? DOWN : UP)) {
        edits.length = first
        blocked.set(cell, '遇到楼板，请先拆除')
        return
      }
      const conflict = blockReason(w, cell, fill)
      if (conflict) {
        edits.length = first
        blocked.set(cell, conflict)
        return
      }
      edits.push({ action: fill ? 'fill' : 'dig', cell })
    }
  }
  if (tool === 'wall' && job.trace?.length) {
    for (const { x, y, dir } of job.trace) {
      if (!inside(s, { x, y, z: level })) {
        blocked.set(-1, '墙线越界，请缩小范围')
        continue
      }
      if (level + layers - 1 > s.maxZ) {
        blocked.set(cellId(x, y, level), '高于世界上限，请降低墙高')
        continue
      }
      for (let k = 0; k < layers; k++) plate(cellId(x, y, level + k), dir)
    }
    return result
  }
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      if (tool === 'post') {
        const cell = cellId(x, y, level)
        if (s.posts.has(cell)) skipped.add(cell)
        else edits.push({ action: 'post', cell })
        continue
      }
      if (isEarth(tool)) {
        earth(x, y)
        continue
      }
      const vertical = job.dir === 1 || job.dir === 3
      if (tool === 'wall' && (vertical ? x !== start.x : y !== start.y)) continue
      const steps = tool === 'wall' || tool === 'rim' ? layers : 1
      if (level + steps - 1 > s.maxZ) {
        blocked.set(cellId(x, y, level), '高于世界上限，请降低墙高')
        continue
      }
      for (let k = 0; k < steps; k++) {
        const id = cellId(x, y, level + k)
        if (tool === 'rim') {
          if (y === top) plate(id, 0)
          if (x === right) plate(id, 1)
          if (y === bottom) plate(id, 2)
          if (x === left) plate(id, 3)
        } else plate(id, tool === 'floor' ? DOWN : tool === 'roof' ? UP : job.dir)
      }
    }
  return result
}
