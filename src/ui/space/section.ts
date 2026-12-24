import type { Position } from '@/core/types/building'
import { drawContents } from '@/rendering/matter'
import { game } from '@/app/session'
import { COLS, ROWS } from '@/data/balance'
import { formatLevel, plates } from '@/data/structure'
import { buildingAt, cellId, cellVolume, DOWN, panelAt, solid, UP } from '@/world/space/geometry'
import { columnAt } from '@/world/space/surface'
import { canvasContext, element } from '../dom'
import { workshop as ws } from './state'

/** The same window and transform serve painting and pointer picking.
 * Track the focus if the user scrolls beyond the local section. */
function slice() {
  const c = element('zSlice', 'canvas')
  const f = ws.focus!
  const w = game.world,
    s = w.space
  const length = ws.axis === 'x' ? COLS : ROWS,
    cols = Math.min(length, 15)
  const first = Math.max(0, Math.min(length - cols, f[ws.axis] - Math.floor(cols / 2)))
  const pos = (u: number) => (ws.axis === 'x' ? { x: first + u, y: f.y } : { x: f.x, y: first + u })
  let floor = 0,
    roof = 0
  for (let u = 0; u < cols; u++) {
    const p = pos(u)
    floor = Math.min(floor, columnAt(w, p.x, p.y, 0).bed)
    for (let z = 1; z <= s.maxZ; z++) {
      const id = cellId(p.x, p.y, z)
      if (
        s.liquids.has(id) ||
        buildingAt(w, id) ||
        panelAt(s, id, UP) ||
        panelAt(s, id, DOWN) ||
        solid(w, id)
      )
        roof = Math.max(roof, z)
    }
  }
  const bottom = Math.max(s.minZ, Math.min(w.level - 1, -4, floor - 1))
  const top = Math.min(s.maxZ, Math.max(w.level + 1, roof))
  const rows = top - bottom + 1
  return { c, f, s, cols, rows, top, bottom, pos }
}
const pad = 77,
  dx = 44,
  dy = 35
export function pickSlice(event: MouseEvent) {
  const { c, cols, rows, top, pos } = slice()
  const rect = c.getBoundingClientRect()
  const u = Math.floor((((event.clientX - rect.left) / rect.width) * (cols * dx + pad) - pad) / dx)
  const v = Math.floor(((event.clientY - rect.top) * rows) / rect.height)
  if (v < 0 || v >= rows || u >= cols) return
  return { z: top - v, point: u >= 0 ? pos(u) : ws.focus! }
}
export function drawSlice() {
  const { c, f, s, cols, rows, top, bottom, pos } = slice()
  const w = game.world,
    ctx = canvasContext(c)
  c.width = pad + cols * dx
  c.height = rows * dy
  ctx.fillStyle = '#0d1d27'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.font = 'bold 22px monospace'
  const sides = ws.axis === 'x' ? ([3, 1] as const) : ([0, 2] as const)
  for (let z = top; z >= bottom; z--) {
    const y = (top - z) * dy
    ctx.fillStyle = z === w.level ? '#ffd68a' : '#b3cace'
    ctx.fillText(formatLevel(z), 7, y + 25)
    for (let u = 0; u < cols; u++) {
      const p = pos(u),
        id = cellId(p.x, p.y, z)
      const x = pad + u * dx
      ctx.fillStyle = solid(w, id)
        ? ['#b5855c', '#926644', '#775138', '#5d4437', '#48342d'][Math.min(4, Math.max(0, -z - 1))]!
        : z >= 0
          ? '#1d3442'
          : '#303b39'
      ctx.fillRect(x + 1, y + 1, dx - 2, dy - 2)
      const cap = cellVolume(w, id)
      drawContents(ctx, s, id, cap, x + 1, y + 1, dx - 2, dy - 2)
      const amount = s.liquids.get(id)?.liters ?? 0
      if (amount > 0) {
        const h = y + dy * (1 - Math.min(1, (amount + (s.deposits.get(id)?.liters ?? 0)) / cap))
        if (amount < cap || !s.liquids.has(cellId(p.x, p.y, z + 1))) {
          ctx.fillStyle = '#c3ffec'
          ctx.fillRect(x, h, dx, 3)
        }
      }
      if (buildingAt(w, id)) {
        ctx.fillStyle = '#ffc16f'
        ctx.fillRect(x + 9, y + 8, dx - 18, dy - 16)
      }
      for (const d of [UP, DOWN, ...sides] as const) {
        const panel = panelAt(s, id, d)
        if (!panel) continue
        const edge = d === sides[0] ? x : x + dx - 4
        const yy = d === UP ? y : y + dy - 4
        ctx.fillStyle = plates[panel.material].color
        if (d >= 4) ctx.fillRect(x, yy, dx, 4)
        else ctx.fillRect(edge, y, 4, dy)
        if (panel.fitting !== 'wall') {
          ctx.fillStyle = panel.opening ? '#89ffb7' : '#ff826b'
          if (d >= 4) ctx.fillRect(x + dx / 2 - 5, yy - 2, 10, 8)
          else {
            const height = Math.max(6, (panel.span ?? 0) * dy)
            ctx.fillRect(edge - 2, y + (1 - panel.height) * dy - height / 2, 8, height)
          }
        }
      }
      if (p[ws.axis] === f[ws.axis]) {
        ctx.fillStyle = '#9bf9f827'
        ctx.fillRect(x, y, dx, dy)
        if (z === w.level) {
          ctx.strokeStyle = '#ffde90'
          ctx.lineWidth = 4
          ctx.strokeRect(x + 2, y + 2, dx - 4, dy - 4)
        }
      }
    }
    if (z === w.level) {
      ctx.strokeStyle = '#ffcd77'
      ctx.lineWidth = 2
      ctx.strokeRect(pad, y + 1, cols * dx, dy - 2)
    }
  }
}

let moving = false
export function grabCut(p: Position | null) {
  const f = ws.focus
  if (!p || !f || ws.page !== 'section') return false
  const dx = Math.abs(f.x - p.x),
    dy = Math.abs(f.y - p.y)
  moving = ws.axis === 'x' ? Math.abs(dx - 3) <= 1 && dy <= 1 : Math.abs(dy - 3) <= 1 && dx <= 1
  return moving
}
export function rotateCut(p: Position | null, finish = false) {
  if (!moving) return false
  if (finish) moving = false
  const f = ws.focus
  if (p && f && ws.page === 'section') {
    ws.axis = Math.abs(p.x - f.x) >= Math.abs(p.y - f.y) ? 'x' : 'y'
    drawSlice()
  }
  return true
}
