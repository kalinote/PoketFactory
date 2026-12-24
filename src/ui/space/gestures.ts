import type { Position } from '@/core/types/building'
import { cam } from '@/rendering/camera'
import { canvas } from '@/rendering/surface'
import { traceWall, type WallEdge } from '@/world/space/stroke'
import { rectangle } from '@/world/space/plan'
import { ui } from '../state'
import { workshop as ws, type Preview } from './state'
import { editing, previewEdit } from './editor'
import { refreshWorkshop } from './panel'
import { frameSelection } from './workshop'

let drag: null | { old: Preview; anchor: Position; dir: typeof ws.dir; trace?: readonly WallEdge[] } = null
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
  if (!ws.preview || !editing()) return
  if (ws.sheet) {
    ws.sheet = null
    ws.changed = true
  }
  const dir = ws.dir
  if (ws.tool === 'pour') drag = { old: ws.preview, anchor: p, dir }
  if (['panel', 'remove', 'pour'].includes(ws.tool)) {
    if (ws.tool === 'pour') previewEdit(p, p)
    refreshWorkshop()
    return
  }
  const wall = ws.tool === 'wall'
  const first = wall ? snap(e, p) : undefined
  const anchor = wall ? p : handle(e, ws.preview, p)
  drag = { old: ws.preview, anchor, dir, trace: first ? [] : undefined }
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
  previewEdit(drag.anchor, end, drag.trace)
  refreshWorkshop()
}
export function finishSelection(end?: Position, e?: PointerEvent) {
  if (drag && editing()) {
    if (end) updateSelection(end, e)
    else {
      ws.dir = drag.dir
      ws.preview = drag.old
      ws.focus = drag.old.end
      refreshWorkshop()
    }
  }
  drag = null
  if (end) frameSelection()
}
