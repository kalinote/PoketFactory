import { pixelRatio } from '@/rendering/detail'
import { profileSegment } from '@/rendering/route-section'
import { isPortClosed } from '@/buildings/masks'
import { joint, lineFamily, postAt } from '@/world/space/lines'
import { GRAVITY_BAR } from '@/simulation/fluid/liquids'
import { readAir } from '@/simulation/environment/air'
import { surface } from '@/simulation/space/liquid'
import { showSpill } from './hydraulics'
import { aperture, clearFace, roomOpening, slot } from '@/world/space/links'
import { FLUIDS } from '@/data/fluids'
import {
  adjacent,
  planarPortFree,
  gasVolume,
  liquidAt,
  depositAt,
  heightOf,
  opposite,
} from '@/world/space/geometry'
import type { Position } from '@/core/types/building'
import { intensity } from '@/rendering/liquidMotion'
import { drawContents, layerColor } from '@/rendering/matter'
import { game } from '@/app/session'
import { COLS, ROWS } from '@/data/balance'
import { METRIC, depthM } from '@/data/scale'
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
    cols = Math.min(length, 15, Math.max(1, Math.floor((c.clientWidth - 42) / 18)))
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
        s.posts.has(id) ||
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
const pad = 84,
  dx = 44,
  dy = dx

function liquidState(id: number) {
  const w = game.world,
    s = w.space,
    below = adjacent(s, id, DOWN)
  if (below < 0 || solid(w, below)) return '积液'
  const panel = panelAt(s, id, DOWN)
  if (!aperture(panel)) return '底板承托'
  if (!clearFace(w, id, DOWN, below, panel) || !roomOpening(w, id, below, DOWN)) return '通路封闭'
  if (gasVolume(w, below) < cellVolume(w, below) * 1e-7) return '积液'
  if ((s.currents.get(id)?.faces?.[DOWN] ?? 0) < 0) return '下落中'
  const density = s.liquids.get(id)?.layers[0]?.density ?? 0
  return readAir(game, below).pressure >= surface(game, id).head + density * GRAVITY_BAR
    ? '气体背压'
    : '下方未满'
}
export function sliceDetail() {
  const w = game.world,
    f = ws.focus!,
    id = cellId(f.x, f.y, w.level),
    cell = w.space.liquids.get(id)
  if (!cell)
    return (
      formatLevel(w.level) +
      (w.space.scale === METRIC ? ' · ' + w.level + ' m · 点选切层' : ' · 点剖面定位高度')
    )
  const key = Object.keys(cell.layers.at(-1)!.fluids)[0]!
  const amount = cell.liters < 0.01 ? '<0.01' : Number(cell.liters.toFixed(2)).toLocaleString('zh-CN')
  const pct = (100 * cell.liters) / cellVolume(w, id)
  if (w.space.scale === METRIC) {
    const depth = depthM(cell.liters, cellVolume(w, id))
    return amount + ' L · ' + (depth < 0.01 ? '<0.01' : Number(depth.toFixed(2))) + ' m · ' + liquidState(id)
  }
  return (
    (FLUIDS[key]?.name ?? '液体') +
    ' ' +
    amount +
    ' L · ' +
    (pct < 0.1 ? '<0.1' : Number(pct.toFixed(1))) +
    '% · ' +
    liquidState(id)
  )
}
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
  const width = pad + cols * dx,
    height = rows * dy
  const cssWidth = c.clientWidth
  if (!cssWidth) return
  const scale = cssWidth / width
  const ratio = pixelRatio(cssWidth, height * scale)
  const resize =
    c.width !== Math.round(cssWidth * ratio) ||
    c.height !== Math.round(height * scale * ratio) ||
    !c.style.height
  if (resize) {
    c.width = Math.round(cssWidth * ratio)
    c.height = Math.round(height * scale * ratio)
    c.style.height = height * scale + 'px'
    const body = c.parentElement!
    body.scrollTop = Math.max(0, (top - w.level + 0.5) * dy * scale - body.clientHeight / 2)
  }
  ctx.setTransform(c.width / width, 0, 0, c.height / height, 0, 0)
  ctx.fillStyle = '#0d1d27'
  ctx.fillRect(0, 0, width, height)
  ctx.font = 'bold 22px monospace'
  const tracks: { id: number; x: number; y: number }[] = []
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
      const amount = liquidAt(s, id)
      const occupied = amount + depositAt(s, id)
      const h = y + dy * (1 - Math.min(1, occupied / cap))
      const trace = amount > 0 && amount * dy * scale < cap
      drawContents(ctx, s, id, cap, x + 1, y, dx - 2, dy, true)
      if (amount > 0) {
        // The open-channel solver skips empty intermediate cells.
        // Project the measured spill only in the plane of the slice.
        const flow = s.currents.get(id)
        if (flow?.lips) {
          for (const side of sides) {
            const lip = flow.lips[side]
            if (lip === undefined) continue
            const start = (top + 1 - lip) * dy
            if (h - start < 3) continue
            const strength = intensity((flow.faces?.[side] ?? 0) / cap)
            const width = 3 + 11 * strength
            const left = side === sides[0] ? x + 1 : x + dx - width - 1
            ctx.save()
            ctx.fillStyle = layerColor(s.liquids.get(id)!.layers.at(-1)!)
            ctx.globalAlpha = strength
            ctx.fillRect(left, start, width, h - start)
            ctx.fillStyle = '#f4fff9'
            for (let v = 0; v < Math.ceil((h - start) / dy); v++) {
              const shift = (game.runtime.beltAnimTime * 1.2 + u * 0.13) % 1
              const sy = start + (v + shift) * dy
              if (sy < h) ctx.fillRect(left + width * 0.4, sy, 2, Math.min(12, h - sy))
            }
            ctx.fillRect(left - 1, h - 2, width + 2, 3)
            ctx.restore()
          }
        }
        const state = liquidState(id)
        ctx.fillStyle = '#b1f7ff'
        if (trace) ctx.fillRect(x + dx / 2 - 2, Math.max(y, h - 4), 4, 4)
        if (state === '下落中') {
          const pulse = (game.runtime.beltAnimTime * 1.8 + u * 0.13) % 1
          ctx.fillRect(x + dx / 2 - 2, y + 3 + 28 * pulse, 4, 10)
        } else if (state === '下方未满' || state === '气体背压') {
          if (!trace) for (let i = 5; i < dx - 2; i += 10) ctx.fillRect(x + i, h, 5, 2)
        } else if (
          !trace &&
          (occupied < cap * (1 - 1e-7) || !liquidAt(s, adjacent(s, id, UP)) || panelAt(s, id, UP))
        ) {
          ctx.fillRect(x + 1, h, dx - 2, 2)
        }
      }
      const head = postAt(s, id)
      if (head !== undefined) {
        const len = id === head ? dy / 2 : dy
        const top = y + dy - len
        ctx.fillStyle = '#202d34'
        ctx.fillRect(x + dx / 2 - 6, top, 12, len)
        ctx.fillStyle = '#b4c3c4'
        ctx.fillRect(x + dx / 2 - 3, top, 5, len)
        ctx.fillStyle = '#ffc469'
        if (id === head) ctx.fillRect(x + 5, top - 3, dx - 10, 6)
        if (s.posts.get(head)?.foot === z) ctx.fillRect(x + 7, y + dy - 6, dx - 14, 5)
      }
      const device = buildingAt(w, id)
      if (device && !lineFamily(device.type)) {
        ctx.fillStyle = '#ffc16f'
        ctx.fillRect(x + 9, y + 8, dx - 18, dy - 16)
      }
      if (device && lineFamily(device.type)) tracks.push({ id, x: x + dx / 2, y: y + dy / 2 })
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
            const { lo, hi } = slot(panel)
            const height = Math.max(6, (hi - lo) * dy)
            ctx.fillRect(edge - 2, y + (1 - (lo + hi) / 2) * dy - height / 2, 8, height)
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
  const spill = showSpill(cellId(f.x, f.y, w.level))
  const note = element('zSill')
  note.hidden = !spill
  if (spill) {
    note.textContent = spill.levels + ' · ' + spill.tip + ' ›'
    note.title = spill.address
    const axis = ws.axis
    const cross = axis === 'x' ? 'y' : 'x'
    const offset = spill.pos[axis] - pos(0)[axis]
    if (spill.pos[cross] === f[cross] && offset >= 0 && offset < cols) {
      const sx =
        pad + (offset + (spill.sill.dir === sides[0] ? 0 : spill.sill.dir === sides[1] ? 1 : 0.5)) * dx
      const sy = (top + 1 - spill.height) * dy
      ctx.fillStyle = '#ffce6d'
      ctx.beginPath()
      ctx.moveTo(sx, sy)
      ctx.lineTo(sx - 10, sy - 14)
      ctx.lineTo(sx + 10, sy - 14)
      ctx.fill()
      ctx.fillRect(sx - 13, sy - 2, 26, 4)
    }
  }
  // Draw real connections after all cell fills so an adjacent slope
  // cannot be erased by the next storey. A dot is an out-of-plane turn.
  ctx.lineCap = 'round'
  for (const { id, x, y } of tracks) {
    const b = buildingAt(w, id)!
    const family = lineFamily(b.type)
    const color =
      family === 'belt'
        ? '#e9b873'
        : family === 'thermal'
          ? '#f28551'
          : family === 'high'
            ? '#ffd461'
            : '#58cff9'
    for (const d of [sides[1], UP] as const) {
      const link = joint(s, id, d)
      if (link === undefined && (d === UP || !planarPortFree(s, id, d) || panelAt(s, id, d))) continue
      const next = link ?? adjacent(s, id, d),
        other = buildingAt(w, next)
      if (
        !other ||
        family !== lineFamily(other.type) ||
        isPortClosed(b, d) ||
        isPortClosed(other, opposite[d])
      )
        continue
      if (family === 'belt' && b.dir !== d && other.dir !== opposite[d]) continue
      ctx.beginPath()
      ctx.moveTo(x, y)
      profileSegment(ctx, x, y, x + (d === UP ? 0 : dx), y - (heightOf(next) - heightOf(id)) * dy, dy)
      ctx.strokeStyle = '#0f202a'
      ctx.lineWidth = 12
      ctx.stroke()
      ctx.strokeStyle = color
      ctx.lineWidth = 6
      ctx.stroke()
    }
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, 6, 0, 2 * Math.PI)
    ctx.fill()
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
