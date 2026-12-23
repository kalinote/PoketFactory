import { drawContents, layerColor } from './matter'
import { game } from '@/app/session'
import type { Face, Panel } from '@/core/types/space'
import { plates } from '@/data/structure'
import { ui } from '@/ui/state'
import { workshop as ws } from '@/ui/space/state'
import {
  adjacent,
  buildingAt,
  cellId,
  cellVolume,
  DOWN,
  FACES,
  panelAt,
  solid,
  UP,
} from '@/world/space/geometry'
import { ctx } from './surface'
import { cam } from './camera'
import { visibleFaces } from '@/world/space/sections'

// Work in a 38 by 38 local coordinate system centered on the selected voxel.
function tile(x: number, y: number) {
  const n = ui.tileSize
  ctx.save()
  ctx.translate((x + 0.5) * n, (y + 0.5) * n)
  ctx.scale(n / 38, n / 38)
}

function arrow(dir: number, color: string, offset = 0) {
  ctx.save()
  ctx.rotate((dir * Math.PI) / 2)
  ctx.translate(0, offset)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(-5, 1)
  ctx.lineTo(0, -5)
  ctx.lineTo(5, 1)
  ctx.lineTo(1.5, 1)
  ctx.lineTo(1.5, 5)
  ctx.lineTo(-1.5, 5)
  ctx.lineTo(-1.5, 1)
  ctx.fill()
  ctx.restore()
}

function projection(id: number) {
  const w = game.world,
    s = w.space
  const below = adjacent(s, id, DOWN)
  if (below < 0 || solid(w, below)) return
  const hole = w.level <= 0 && !panelAt(s, id, DOWN)
  if (hole) {
    ctx.fillStyle = '#0c1820'
    ctx.fillRect(-19, -19, 38, 38)
    ctx.fillStyle = '#463d36'
    ctx.fillRect(-18, -18, 36, 6)
    ctx.fillStyle = '#89674a'
    ctx.fillRect(-18, -18, 36, 2)
  }
  if (!ws.ghost || ui.airView) return
  const upper = s.liquids.get(below)?.layers.at(-1)
  const wet = !!upper || s.deposits.has(below)
  const machine = buildingAt(w, below)
  const built = s.panels.size && FACES.some((d) => panelAt(s, below, d))
  if (!wet && !machine && !built) return
  ctx.fillStyle = upper ? layerColor(upper) + '6b' : '#78cbc719'
  ctx.fillRect(-17, -17, 34, 34)
  ctx.save()
  ctx.setLineDash([4, 3])
  ctx.strokeStyle = wet ? '#76dfed98' : '#b1e6e388'
  ctx.lineWidth = 1.4
  ctx.strokeRect(-16, -16, 32, 32)
  if (machine) ctx.strokeRect(-10, -10, 20, 20)
  ctx.restore()
  if (wet || machine) arrow(2, '#bcf0e993')
}

function deck(panel: Panel, top: boolean) {
  const color = plates[panel.material].color
  if (top) {
    ctx.strokeStyle = color + 'd4'
    ctx.lineWidth = 1.5
    ctx.strokeRect(-16, -16, 32, 32)
    ctx.beginPath()
    for (let d = 0; d <= 27; d += 9) {
      ctx.moveTo(-16 + d, -16)
      ctx.lineTo(-16, -16 + d)
      ctx.moveTo(16 - d, 16)
      ctx.lineTo(16, 16 - d)
    }
    ctx.strokeStyle = color + '83'
    ctx.stroke()
  } else {
    ctx.fillStyle = '#19262a'
    ctx.fillRect(-19, -19, 38, 38)
    ctx.fillStyle = color + '8c'
    ctx.fillRect(-18, -18, 36, 36)
    ctx.fillStyle = color
    ctx.fillRect(-18, -18, 36, 2)
    ctx.fillStyle = '#14242cb2'
    ctx.fillRect(-18, 15, 36, 3)
    for (const px of [-14, 12]) for (const py of [-13, 11]) ctx.fillRect(px, py, 2.5, 2.5)
  }
}

function liquid(id: number, liters: number, temp: number, color: string) {
  const w = game.world,
    s = w.space
  const v = liters / cellVolume(w, id)
  const t = game.runtime.beltAnimTime
  const pulse = Math.sin(id + t * 2.7)
  ctx.fillStyle = '#0b1d26a6'
  ctx.fillRect(-19, -19, 38, 38)
  ctx.fillStyle = color + (v > 0.92 ? 'c4' : v > 0.22 ? '9d' : '72')
  ctx.fillRect(-19, -19, 38, 38)
  ctx.fillStyle = '#77defd23'
  ctx.fillRect(-18, -17, 36, 7)
  ctx.fillStyle = '#081d2fbd'
  ctx.fillRect(-17, -13, 6, 26)
  drawContents(ctx, s, id, cellVolume(w, id), -16, -12, 4, 24)
  ctx.strokeStyle = '#b4f9ffad'
  ctx.lineWidth = 1.3
  ctx.beginPath()
  for (const y of [-7, 8]) {
    ctx.moveTo(-6 + pulse * 3, y)
    ctx.quadraticCurveTo(-2 + pulse * 3, y - 2, 3 + pulse * 3, y)
    ctx.lineTo(8 + pulse * 3, y)
  }
  ctx.stroke()
  const current = s.currents.get(id)
  if (current && current.rate > 0.05) {
    if (current.dir === DOWN) {
      ctx.beginPath()
      ctx.arc(1, 0, 7 + pulse, 0, Math.PI * 2)
      ctx.stroke()
    }
    arrow((current.dir % 4) + (current.dir === DOWN ? 1 : 0), '#e0faff', pulse * 2)
  }
  if (temp >= 80 || (s.phaseRates.get(id) ?? 0) > 0.0001) {
    for (let i = 0; i < 3; i++) {
      const phase = (t * 1.3 + i * 0.4) % 1
      ctx.beginPath()
      ctx.arc(8 + i * 3 + 2 * Math.sin(i + t), 10 - 21 * phase, 1 + 1.5 * phase, 0, Math.PI * 2)
      ctx.stroke()
    }
  }
}

export function drawGroundFeatures(x0: number, y0: number, x1: number, y1: number) {
  const w = game.world,
    s = w.space
  if (!s.enabled && !w.level) return
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const id = cellId(x, y, w.level)
      if (solid(w, id)) continue
      const floor = panelAt(s, id, DOWN)
      const cell = s.liquids.get(id),
        bed = s.deposits.get(id)
      if (!floor && !cell && !bed && w.level === 0 && !s.changed.has(cellId(x, y, -1))) continue
      tile(x, y)
      if (floor) deck(floor, false)
      else projection(id)
      if (cell) {
        const upper = cell.layers.at(-1)!
        liquid(id, cell.liters, upper.temp, layerColor(upper))
      }
      if (bed) {
        // Distinct crystalline facets remain visible underneath a liquid film.
        ctx.fillStyle = '#e1eef6c9'
        ctx.beginPath()
        ctx.moveTo(-8, 15)
        ctx.lineTo(-3, 7)
        ctx.lineTo(0, 10)
        ctx.lineTo(5, 4)
        ctx.lineTo(10, 9)
        ctx.lineTo(14, 7)
        ctx.lineTo(17, 15)
        ctx.fill()
        if (!cell) drawContents(ctx, s, id, cellVolume(w, id), -17, -16, 34, 32)
      }
      ctx.restore()
    }
}

function wall(p: Panel, d: Face) {
  ctx.save()
  ctx.rotate((d * Math.PI) / 2)
  ctx.fillStyle = '#0b181f'
  ctx.fillRect(-19, -22.5, 38, 7)
  ctx.fillStyle = plates[p.material].color
  ctx.fillRect(-18.5, -21.5, 37, 5)
  ctx.fillStyle = '#fffbdf8a'
  ctx.fillRect(-18.5, -21.5, 37, 1.3)
  ctx.fillStyle = '#22323d'
  ctx.fillRect(-15, -20, 2, 2)
  ctx.fillRect(13, -20, 2, 2)
  if (p.temp > 85) {
    ctx.fillStyle = p.temp > 250 ? '#f47745' : '#f9c365'
    ctx.fillRect(-11, -20, 22, 2)
  }
  ctx.restore()
}

function fitting(p: Panel) {
  if (p.fitting === 'wall') return
  ctx.save()
  if (p.dir < 4) {
    ctx.rotate((p.dir * Math.PI) / 2)
    ctx.translate(0, -18)
  } else ctx.translate(p.dir === UP ? 7 : -7, p.dir === UP ? -7 : 7)
  const color =
    p.fitting === 'heat' ? '#ffb66b' : !p.opening ? '#ff8079' : p.fitting === 'pipe' ? '#bdb6ff' : '#72f4ca'
  ctx.fillStyle = '#0d2027'
  ctx.strokeStyle = color
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.arc(0, 0, 7, 0, 2 * Math.PI)
  ctx.fill()
  ctx.stroke()
  if (!p.opening && p.fitting !== 'heat') {
    ctx.fillStyle = color
    ctx.fillRect(-4, -1, 8, 2)
  } else if (p.fitting === 'valve' || p.fitting === 'pipe') {
    ctx.beginPath()
    ctx.arc(0, 0, 3.1, 0, 2 * Math.PI)
    if (p.fitting === 'pipe') ctx.stroke()
    else {
      ctx.fillStyle = color
      ctx.fill()
    }
  } else if (p.fitting === 'heat') {
    ctx.fillStyle = color
    for (const x of [-4, -1, 2]) ctx.fillRect(x, -3, 2, 6)
  } else arrow((p.fitting === 'inlet') !== (p.dir === DOWN) ? 2 : 0, color)
  ctx.restore()
}

function face(d: Face, color: string) {
  ctx.fillStyle = color
  if (d < 4) {
    ctx.rotate((d * Math.PI) / 2)
    ctx.fillRect(-15, -18, 30, 4)
  } else {
    const side = d === UP ? -1 : 1
    ctx.fillRect(-9, side * 14 - 1.5, 18, 3)
    arrow(d === UP ? 0 : 2, color, -7)
  }
}

function cursor() {
  if (!ws.open || !ws.focus) return
  const t = ui.tileSize
  const pv = ws.preview,
    a = pv?.start ?? ws.focus,
    b = pv?.end ?? a
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y)
  const cols = Math.abs(a.x - b.x) + 1,
    rows = Math.abs(a.y - b.y) + 1
  const color = pv?.error ? '#ff8179' : pv ? '#6bf6c8' : '#ffe296'
  ctx.save()
  ctx.lineWidth = 2.5 / Math.max(0.55, cam.zoom)
  ctx.strokeStyle = '#14232f'
  ctx.strokeRect(t * x, t * y, t * cols, t * rows)
  ctx.fillStyle = color + (pv ? '36' : '15')
  ctx.fillRect(t * x, t * y, t * cols, t * rows)
  ctx.strokeStyle = color
  ctx.strokeRect(t * x + 1, t * y + 1, t * cols - 2, t * rows - 2)
  if (ws.page === 'inspect' || (ws.page === 'parts' && ws.tool !== 'shell')) {
    for (let j = y; j < y + rows; j++)
      for (let i = x; i < x + cols; i++) {
        tile(i, j)
        face(ws.dir, color)
        ctx.restore()
      }
  }
  ctx.restore()
}

export function drawStructure(x0: number, y0: number, x1: number, y1: number) {
  const w = game.world,
    s = w.space
  if (s.panels.size) {
    // Draw each shared edge just once. The fitting is anchored to its
    // owner, including its direction, even when seen from the other side.
    const faces = visibleFaces(s, w.level, x0, y0, x1, y1)
    for (const { panel: p, x, y, side } of faces) {
      if (side === DOWN) continue
      tile(x, y)
      if (side === UP) deck(p, true)
      else wall(p, side)
      ctx.restore()
    }
    for (const { panel: p, x, y, side } of faces) {
      if (p.fitting === 'wall') continue
      tile(x, y)
      fitting(side === p.dir ? p : { ...p, dir: side })
      ctx.restore()
    }
  }
  cursor()
}
