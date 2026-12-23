import { game } from '@/app/session'
import { COLS, ROWS } from '@/data/balance'
import { formatLevel, plates } from '@/data/structure'
import { buildingAt, cellId, cellVolume, DOWN, panelAt, solid, UP, waterAt } from '@/world/space/geometry'
import { canvasContext, element } from '../dom'
import { workshop as ws } from './state'

function slice() {
  const c = element('zSlice', 'canvas')
  const f = ws.focus!
  const s = game.world.space
  const length = ws.axis === 'x' ? COLS : ROWS
  const cols = Math.min(length, 15),
    rows = s.maxZ - s.minZ + 1
  const first = Math.max(0, Math.min(length - cols, f[ws.axis] - Math.floor(cols / 2)))
  const pos = (u: number) => (ws.axis === 'x' ? { x: first + u, y: f.y } : { x: f.x, y: first + u })
  return { c, f, s, cols, rows, pos }
}

export function pickSlice(event: MouseEvent) {
  const { c, s, cols, rows, pos } = slice()
  const rect = c.getBoundingClientRect()
  const u = Math.floor(((event.clientX - rect.left) / rect.width) * (cols + 2.3) - 2.3)
  const v = Math.floor(((event.clientY - rect.top) / rect.height) * rows)
  if (v < 0 || v >= rows || u >= cols) return
  return { z: s.maxZ - v, point: u >= 0 ? pos(u) : ws.focus! }
}
export function drawSlice() {
  const { c, f, s, cols, rows, pos } = slice()
  const w = game.world,
    ctx = canvasContext(c)
  const dx = 32,
    dy = 26,
    pad = (dx * 2.3) | 0
  c.width = pad + cols * dx
  c.height = rows * dy
  ctx.fillStyle = '#0c191c'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.font = 'bold 20px monospace'
  for (let z = s.maxZ; z >= s.minZ; z--) {
    const y = (s.maxZ - z) * dy
    ctx.fillStyle = z === w.level ? '#ffd68a' : '#819a9e'
    ctx.fillText(formatLevel(z), 6, y + 20)
    for (let u = 0; u < cols; u++) {
      const p = pos(u),
        id = cellId(p.x, p.y, z)
      const x = pad + u * dx
      const depth = waterAt(s, id) / cellVolume(w, id)
      ctx.fillStyle = solid(w, id) ? '#624e3d' : z >= 0 ? '#20373e' : '#303b39'
      ctx.fillRect(x + 1, y + 1, dx - 2, dy - 2)
      if (depth) {
        ctx.fillStyle = '#36bced'
        ctx.fillRect(x, y + dy * (1 - depth), dx, Math.max(2, dy * depth))
      }
      if (buildingAt(w, id)) {
        ctx.fillStyle = '#ffc16f'
        ctx.fillRect(x + 8, y + 6, dx - 16, dy - 12)
      }
      const sides = ws.axis === 'x' ? ([3, 1] as const) : ([0, 2] as const)
      for (const d of [UP, DOWN, ...sides] as const) {
        const panel = panelAt(s, id, d)
        if (!panel) continue
        ctx.fillStyle = panel.fitting === 'wall' ? plates[panel.material].color : '#89f0b8'
        if (d === UP || d === DOWN) ctx.fillRect(x, y + (d === UP ? 0 : dy - 3), dx, 3)
        else ctx.fillRect(x + (d === sides[0] ? 0 : dx - 3), y, 3, dy)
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
