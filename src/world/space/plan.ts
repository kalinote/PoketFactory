import { AREA } from '@/data/atmosphere'
import type { Position } from '@/core/types/building'
import type { WorldState } from '@/core/types/game'
import type { Face, Plate, Fitting } from '@/core/types/space'
import {
  adjacent,
  cellId,
  DOWN,
  faceKey,
  FACES,
  inside,
  opposite,
  lakeCell,
  liquidAt,
  panelAt,
  solid,
  UP,
} from './geometry'
import { columnAt } from './surface'
import type { WallEdge } from './stroke'
import type { Edit } from './edit'

export type EarthTool = 'dig' | 'grade' | 'fill' | 'tunnel' | 'dredge'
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
  dir: Face
  thickness: number
  material: Plate
  opening: number
  span: number
  height: number
  fitting: Fitting
}
export function isEarth(tool: string): tool is EarthTool {
  return ['dig', 'grade', 'tunnel', 'fill', 'dredge'].includes(tool)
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
    skipped = new Set<number>(),
    wet = new Set<number>(),
    breach = new Set<number>()
  const keys = new Set<number>()
  const result = { edits, blocked, skipped, wet, breach, river: false, arrows: new Map<number, Face>() }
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
      edits.push({ action: 'panel', cell: id, dir, material, thickness, fitting, opening, span, height })
    else if (!s.panels.has(key))
      edits.push({ action: 'panel', cell: id, dir, material, thickness, fitting: 'wall' })
    else skipped.add(id)
  }
  function earth(x: number, y: number) {
    const id = cellId(x, y, w.level)
    if (tool === 'tunnel') {
      if (!solid(w, id)) skipped.add(id)
      else edits.push({ action: 'dig', cell: id })
      return
    }
    const c = columnAt(w, x, y)
    if (c.device >= 0) {
      blocked.set(c.device, '已有设备，请移开或缩小范围')
      return
    }
    if (c.cap) {
      blocked.set(c.cap.cell, '有板材遮挡，请先拆板')
      return
    }
    const fill = tool === 'fill'
    if (c.depth > 0 && tool !== 'dredge') {
      blocked.set(c.liquid, fill ? '先排空液体再回填' : '水下施工请选「疏浚」')
      return
    }
    if (!fill && s.deposits.has(c.floor)) {
      blocked.set(c.floor, '请先移走坑底沉积')
      return
    }
    const n = tool === 'grade' ? c.bed - target : layers
    if (n < 1) {
      skipped.add(id)
      return
    }
    if (c.bed + (fill ? n : -n) < s.minZ || c.bed + (fill ? n : -n) > s.maxZ + 1) {
      blocked.set(id, '超出世界高度，请减少层数')
      return
    }
    for (let i = 0; i < n; i++) {
      const z = c.bed + (fill ? i : -1 - i)
      const cell = cellId(x, y, z)
      if (solid(w, cell) === fill) {
        blocked.set(cell, fill ? '上方被占用，请减少层数' : '下方有空洞，请减少深度')
        return
      }
      if (panelAt(s, cell, fill ? DOWN : UP)) {
        blocked.set(cell, '遇到楼板，请先拆除')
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
  for (const edit of edits) {
    if (edit.action !== 'dig') continue
    for (const dir of FACES) {
      if (panelAt(s, edit.cell, dir)) continue
      const other = adjacent(s, edit.cell, dir)
      if (other < 0) continue
      if (liquidAt(s, other) > 1e-6 || lakeCell(w, other)) {
        wet.add(edit.cell)
        if (s.hydrology?.channel.has(other % AREA)) result.river = true
        if (!result.arrows.has(edit.cell)) result.arrows.set(edit.cell, opposite[dir])
      }
      if (!solid(w, other) && (tool === 'tunnel' || (dir !== UP && w.space.changed.has(other))))
        breach.add(edit.cell)
    }
  }
  return result
}
