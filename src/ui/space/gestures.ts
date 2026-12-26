import type { Position } from '@/core/types/building'
import { cam } from '@/rendering/camera'
import { canvas } from '@/rendering/surface'
import { traceWall, type WallEdge } from '@/world/space/stroke'
import { rectangle } from '@/world/space/plan'
import { ui } from '../state'
import { isSiteTool } from '@/data/tools'
import { footingLevel } from '@/world/space/surface'
import { game } from '@/app/session'
import { followsFooting, workshop as ws, releaseTime, type Preview } from './state'
import { editing, previewEdit } from './editor'
import { refreshWorkshop } from './panel'
import { frameSelection, confirmJob, cancelEdit } from './workshop'

let drag: null | { anchor: Position; dir: typeof ws.dir; trace?: readonly WallEdge[]; review: boolean } = null
function handle(e: PointerEvent, p: Preview, tile: Position) {
  const rect = canvas.getBoundingClientRect()
  const x = e.clientX - rect.left - cam.x,
    y = e.clientY - rect.top - cam.y,
    t = cam.zoom * ui.tileSize
  const r = rectangle(p.start, p.end)
  if (r.left === r.right && r.top === r.bottom) return tile
  for (const a of [r.left, r.right + 1])
    for (const b of [r.top, r.bottom + 1]) {
      if (Math.hypot(x - a * t, y - b * t) < Math.min(t * 0.42, 18))
        return { x: a === r.left ? r.right : r.left, y: b === r.top ? r.bottom : r.top }
    }
  return tile
}
// Near a corner both faces are plausible. Keep the last edge until
// the pointer reaches the next side instead of selecting both in a jitter.
function snap(e: PointerEvent, p: Position): WallEdge | undefined {
  const rect = canvas.getBoundingClientRect(),
    unit = cam.zoom * ui.tileSize
  const x = (e.clientX - rect.left - cam.x) / unit - p.x,
    y = (e.clientY - rect.top - cam.y) / unit - p.y
  const d = [y, 1 - x, 1 - y, x]
  const near = Math.min(...d)
  const dir = d.indexOf(near) as WallEdge['dir']
  if (near >= 0 && near < 0.3 && Math.abs((dir % 2 ? y : x) - 0.5) < 0.34) return { ...p, dir }
  return undefined
}
export function beginSelection(e: PointerEvent, p: Position) {
  if (!editing()) return
  drag = null
  if (ws.sheet) {
    ws.sheet = null
    ws.changed = true
  }
  const dir = ws.dir
  if (ws.tool === 'pour') drag = { anchor: p, dir, review: true }
  if (['panel', 'remove', 'pour'].includes(ws.tool)) {
    if (ws.tool === 'pour') previewEdit(p, p)
    refreshWorkshop()
    return
  }
  const wall = ws.tool === 'wall'
  const first = wall ? snap(e, p) : undefined
  const old = ws.preview?.error ? null : ws.preview
  const anchor = wall || !old ? p : handle(e, old, p)
  // A slab/outline needs one common plane. Anchor at the first contact,
  // preserve that height while resizing, and respect an explicit Z field.
  if (followsFooting() && !old) ws.z = footingLevel(game.world, anchor.x, anchor.y)
  drag = { anchor, dir, trace: first ? [] : undefined, review: !!old }
  updateSelection(p, e)
}
export function updateSelection(end: Position, e?: PointerEvent) {
  if (!drag || !editing()) return
  if (drag.trace) {
    const edge = e && snap(e, end)
    if (!edge) return
    const trace = traceWall(drag.trace, edge)
    if (trace === drag.trace) return
    drag.trace = trace
    const last = trace.at(-1)!
    ws.dir = last.dir
    end = { x: last.x, y: last.y }
  }
  if (end.x !== drag.anchor.x || end.y !== drag.anchor.y || (drag.trace?.length ?? 0) > 1) drag.review = true
  previewEdit(drag.anchor, end, drag.trace)
  refreshWorkshop()
}
export function finishSelection(end?: Position, e?: PointerEvent) {
  if (!drag || !editing()) {
    drag = null
    return
  }
  if (!end) {
    ws.dir = drag.dir
    drag = null
    cancelEdit()
    return
  }
  const p = ws.preview
  if (!p || end.x !== p.end.x || end.y !== p.end.y || drag.trace) updateSelection(end, e)
  const review = drag.review
  drag = null
  if (ws.preview?.error) releaseTime()
  else if (isSiteTool(ws.tool) && !review && !ws.toHeight && ws.layers === 1 && ws.preview?.count === 1) {
    confirmJob()
    return
  }
  frameSelection()
}
