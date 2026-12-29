import { inserts } from '@/data/interfaces'
import { METRIC } from '@/data/scale'
import { isEarth } from '@/world/space/plan'
import { heightOf, naturalRock } from '@/world/space/geometry'
import { game } from '@/app/session'
import type { Face, Panel } from '@/core/types/space'
import { skyLevel, terrainColumn, terracesOf } from '@/world/space/surface'
import { selectedId } from '@/ui/space/probe'
import { faceNames, formatLevel, plates } from '@/data/structure'
import { ui } from '@/ui/state'
import { workshop as ws } from '@/ui/space/state'
import { panelAt, siteOf, DOWN, UP, faceKey, cellId } from '@/world/space/geometry'
import { displayWorld, drawRelief } from './relief'
import { ctx } from './surface'
import { castShadows, corners, drawCorners, roof, wall } from './cladding'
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

function deck(panel: Panel) {
  const color = plates[panel.material].color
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

export function drawGroundFeatures(x0: number, y0: number, x1: number, y1: number, visualDt: number) {
  drawRelief(x0, y0, x1, y1, visualDt, (c) => {
    ctx.save()
    ctx.translate(19, 19)
    deck(c.cap!)
    ctx.restore()
  })
  for (const [head, post] of displayWorld().space.posts) {
    const { x, y } = siteOf(head),
      z = game.world.level
    if (x < x0 || x > x1 || y < y0 || y > y1 || post.foot > z || heightOf(head) < z) continue
    tile(x, y)
    drawPost(z === heightOf(head))
    ctx.restore()
  }
  const faces = structureFaces(x0, y0, x1, y1)
  const joints = corners(faces.raised)
  castShadows(displayWorld(), ws.follow, faces.raised, joints)
  return { ...faces, joints }
}

export function drawPost(head = true) {
  ctx.fillStyle = '#101d26a8'
  ctx.fillRect(-12, -10, 30, 28)
  ctx.fillStyle = '#263746'
  ctx.fillRect(-15, -14, 30, 28)
  ctx.strokeStyle = '#89a8ae'
  ctx.lineWidth = 2
  ctx.strokeRect(-14, -13, 28, 26)
  ctx.beginPath()
  ctx.moveTo(-12, -11)
  ctx.lineTo(12, 11)
  ctx.moveTo(-12, 11)
  ctx.lineTo(12, -11)
  ctx.stroke()
  if (head) {
    ctx.fillStyle = '#f5b451'
    for (const ix of [-15, 9]) for (const iy of [-14, 8]) ctx.fillRect(ix, iy, 6, 6)
    ctx.fillStyle = '#4e6a76'
    ctx.fillRect(-6, -6, 12, 12)
    ctx.fillStyle = '#bdd0ce'
    ctx.fillRect(-3, -3, 6, 6)
  }
}
function fitting(p: Panel) {
  if (p.fitting === 'wall') return
  ctx.save()
  if (p.dir < 4) {
    ctx.rotate((p.dir * Math.PI) / 2)
    ctx.translate(0, -18)
  } else ctx.translate(p.dir === UP ? 7 : -7, p.dir === UP ? -7 : 7)
  const color =
    p.clog && p.clog > 0.75
      ? '#ff935e'
      : p.fitting === 'heat'
        ? '#ffb66b'
        : !p.opening
          ? '#ff8079'
          : p.fitting === 'pipe'
            ? '#bdb6ff'
            : '#72f4ca'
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
  } else if (inserts[p.fitting]) {
    ctx.fillStyle = color
    if (p.fitting === 'sieve') {
      for (const v of [-2, 2]) {
        ctx.fillRect(v - 0.6, -4, 1.2, 8)
        ctx.fillRect(-4, v - 0.6, 8, 1.2)
      }
    } else if (p.fitting === 'riser') {
      ctx.fillRect(-5, 2, 10, 2)
      ctx.fillRect(-3, -4, 2, 7)
      ctx.fillRect(1, -4, 2, 7)
    } else if (p.fitting === 'diffuser') {
      for (const [x, y] of [
        [0, -2.6],
        [-2.6, 2],
        [2.6, 2],
      ] as const) {
        ctx.beginPath()
        ctx.arc(x, y, 1.55, 0, 2 * Math.PI)
        ctx.fill()
      }
    } else {
      ctx.fillRect(-4, -3, 5, 2)
      ctx.fillRect(-1, 1, 5, 2)
    }
  } else if (p.fitting === 'charge') {
    ctx.fillStyle = color
    ctx.fillRect(-3, -4, 6, 6)
    ctx.fillRect(-5, 3, 10, 2)
  } else if (p.fitting === 'spill') {
    ctx.fillStyle = color
    ctx.fillRect(-5, -4, 6, 2)
    arrow(2, color, 1)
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

// Text is sized in CSS pixels, the anchor always remains in world coordinates.
function tag(x: number, y: number, text: string, color: string) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(1 / cam.zoom, 1 / cam.zoom)
  ctx.font = 'bold 13px system-ui'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const width = ctx.measureText(text).width + 18
  ctx.fillStyle = '#0b202bf2'
  ctx.lineWidth = 1.5
  ctx.strokeStyle = color + 'bd'
  ctx.beginPath()
  ctx.roundRect(-width / 2, -14, width, 28, 6)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = color
  ctx.fillText(text, 0, 0)
  ctx.restore()
}

function hatch(x: number, y: number, w: number, h: number, c: string) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  ctx.fillStyle = c + '23'
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = c + '8a'
  ctx.lineWidth = 1.55 / cam.zoom
  ctx.beginPath()
  for (let i = -h; i < w; i += 11 / cam.zoom) {
    ctx.moveTo(x + i, y)
    ctx.lineTo(x + i + h, y + h)
  }
  ctx.stroke()
  ctx.restore()
}
function cursor() {
  if (ui.airView) return
  const t = ui.tileSize
  const f = ws.focus
  if (
    ui.hoverTile &&
    ui.activeTool === 'pan' &&
    !ui.selectedCell &&
    !ui.isPointerDown &&
    !ws.preview &&
    ws.page !== 'section'
  ) {
    if (ws.hover && panelAt(displayWorld().space, ws.hover.cell, ws.hover.dir)) {
      const pos = siteOf(ws.hover.cell)
      tile(pos.x, pos.y)
      face(ws.hover.dir, '#e4ffdbac')
      ctx.restore()
    } else if (!ws.open || !f) {
      ctx.strokeStyle = '#e4ffdb72'
      ctx.lineWidth = 1.5 / cam.zoom
      ctx.strokeRect(ui.hoverTile.x * t + 1, ui.hoverTile.y * t + 1, t - 2, t - 2)
    }
  }
  if (!ws.open || !f) return
  const midX = (f.x + 0.5) * t,
    midY = (f.y + 0.5) * t
  if (ws.page === 'section') {
    ctx.save()
    ctx.translate(midX, midY)
    if (ws.axis === 'y') ctx.rotate(Math.PI / 2)
    ctx.setLineDash([6 / cam.zoom, 4 / cam.zoom])
    ctx.strokeStyle = '#ffe394'
    ctx.lineWidth = 2 / cam.zoom
    ctx.beginPath()
    ctx.moveTo(-8 * t, 0)
    ctx.lineTo(8 * t, 0)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = '#fff0bd'
    for (const x of [-3 * t, 3 * t]) {
      ctx.beginPath()
      ctx.arc(x, 0, 7 / cam.zoom, 0, 2 * Math.PI)
      ctx.fill()
      ctx.strokeStyle = '#433a28'
      ctx.stroke()
    }
    ctx.restore()
    return
  }
  const w = displayWorld(),
    s = w.space
  const pv = ws.preview
  const tint = pv?.error ? '#ff9c86' : pv?.warning ? '#ffc066' : pv ? '#79f9dc' : '#a6ffd4'
  const faceOnly = pv ? ['remove', 'panel', 'wall', 'rim'].includes(ws.tool) : ws.hit
  ctx.save()
  if (faceOnly) {
    const mark = (x: number, y: number, d: Face) => {
      tile(x, y)
      face(d, tint)
      ctx.restore()
    }
    if (pv) {
      for (const e of pv.commands)
        if ('dir' in e) {
          const p = siteOf(e.cell)
          mark(p.x, p.y, e.dir)
        }
    } else mark(f.x, f.y, ws.dir)
    if (!pv || ws.tool === 'panel' || ws.tool === 'remove') {
      const panel = panelAt(s, selectedId(), ws.dir)
      const d = ws.dir
      const dx = d === 1 ? 1 : d === 3 ? -1 : 0,
        dy = d === 0 ? -1 : d === 2 ? 1 : 0
      if (d < 4 && panel && panel.fitting !== 'wall') {
        tile(f.x, f.y)
        arrow(d, tint, -31)
        if (inserts[panel.fitting]) arrow(((d + 2) % 4) as Face, tint, 31)
        ctx.restore()
      }
      const text = faceNames[d] + '面 · ' + formatLevel(ws.z)
      tag(midX + dx * 0.5 * t, midY + (dy === 1 ? 1 : -1) * (t + 13 / cam.zoom), text, tint)
    }
  } else {
    const a = pv?.start ?? f,
      b = pv?.end ?? a
    const left = Math.min(a.x, b.x) * t,
      top = Math.min(a.y, b.y) * t
    const cols = Math.abs(a.x - b.x) + 1,
      rows = Math.abs(a.y - b.y) + 1,
      width = cols * t,
      height = rows * t
    const edge = 2 / cam.zoom
    ctx.lineWidth = edge
    ctx.strokeStyle = '#172524'
    ctx.strokeRect(left, top, width, height)
    if (pv) hatch(left, top, width, height, tint)
    else {
      ctx.fillStyle = tint + '18'
      ctx.fillRect(left, top, width, height)
    }
    ctx.strokeStyle = tint
    ctx.strokeRect(left + edge / 2, top + edge / 2, width - edge, height - edge)
    if (pv) {
      const d = 6 / cam.zoom
      ctx.fillStyle = '#fcfaf0'
      for (const x of [left, left + width])
        for (const y of [top, top + height]) ctx.fillRect(x - d / 2, y - d / 2, d, d)
      if (!pv.error) {
        const datum =
          isEarth(ws.tool) && pv.draft && cols * rows === 1
            ? terrainColumn(pv.draft, b.x, b.y, ws.follow, ws.reveal, pv.level).bed
            : null
        const note =
          datum === null
            ? cols + ' × ' + rows + ' 格'
            : '地面 ' + (datum > 0 ? '+' : '') + datum + (s.scale === METRIC ? ' m' : ' 层')
        tag(left + width / 2, top - 25 / cam.zoom, note, tint)
      }
      if (pv.count && rows * t * cam.zoom > 66 && cols * t * cam.zoom > 82 && isEarth(ws.tool))
        tag(
          left + width / 2,
          top + height / 2,
          ws.toHeight
            ? '挖至 ' + formatLevel(ws.target)
            : (ws.tool === 'dig' ? '下挖 ' : '填高 ') + ws.layers + ' 层',
          '#f6f8e8',
        )
    } else {
      const c = terrainColumn(w, f.x, f.y, ws.follow, ws.reveal)
      const unit = s.scale === METRIC ? ' m' : ' 层'
      const label = c.depth
        ? '液深 ' + Number(c.depth.toFixed(2)) + unit
        : c.cut
          ? naturalRock(w, c.floor)
            ? '天然岩石'
            : '地层 ' + formatLevel(w.level)
          : '地面 ' + (c.bed > 0 ? '+' : '') + c.bed + unit
      const under = cam.y + (top + height) * cam.zoom < ui.viewH - 125
      tag(
        left + width / 2,
        under && (c.depth || c.bed < 0) ? top + height + 22 / cam.zoom : top - 23 / cam.zoom,
        label,
        c.depth ? '#99eafa' : c.bed < 0 ? '#ffcf80' : tint,
      )
    }
  }
  if (pv) {
    for (const id of pv.skipped) {
      const p = siteOf(id)
      hatch(p.x * t, p.y * t, t, t, '#a8b3b5')
    }
    for (const id of pv.risk) {
      const p = siteOf(id)
      tile(p.x, p.y)
      const dir = pv.arrows?.get(id)
      if (dir !== undefined && dir < 4) arrow(dir, '#ffd074')
      else {
        // An air connection is a warning, not a guessed flow direction.
        ctx.strokeStyle = '#ffd074'
        ctx.lineWidth = 2
        ctx.rotate(Math.PI / 4)
        ctx.strokeRect(-4, -4, 8, 8)
      }
      ctx.restore()
    }
    for (const id of pv.blocked) {
      if (id < 0) continue
      const p = siteOf(id)
      tile(p.x, p.y)
      ctx.fillStyle = '#64282be6'
      ctx.fillRect(-18, -18, 36, 36)
      hatch(-18, -18, 36, 36, '#fa6954')
      ctx.strokeStyle = '#fff2db'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(-8, -8)
      ctx.lineTo(8, 8)
      ctx.moveTo(8, -8)
      ctx.lineTo(-8, 8)
      ctx.stroke()
      ctx.restore()
    }
  }
  ctx.restore()
}

function structureFaces(x0: number, y0: number, x1: number, y1: number) {
  const w = displayWorld(),
    s = w.space
  const faces: ReturnType<typeof visibleFaces> = []
  const raised: typeof faces = []
  const recessed: typeof faces = []
  if (!s.panels.size) return { faces, raised, recessed }
  // Raised plate faces, roof shadows and selection all share the same
  // exposed machinery plane. A deliberate slice still shows just one Z.
  const onTerraces = ws.follow && terracesOf(w).tops.size > 0
  let layer = visibleFaces(s, w.level, x0, y0, x1, y1)
  if (onTerraces) {
    layer = layer.filter((e) => !skyLevel(w, e.x, e.y))
    for (let z = 1; z <= s.maxZ; z++)
      for (const e of visibleFaces(s, z, x0, y0, x1, y1)) if (skyLevel(w, e.x, e.y) === z) layer.push(e)
  }
  const covered = new Set<number>()
  if (!ws.reveal) {
    for (const e of layer)
      if (e.side === UP) {
        const id = cellId(e.x, e.y, w.level)
        for (const d of [0, 1, 2, 3] as const) covered.add(faceKey(s, id, d))
      }
  }
  for (const e of layer) {
    faces.push(e)
    if (
      e.side === UP
        ? !ws.reveal
        : e.side !== DOWN && !covered.has(faceKey(s, cellId(e.x, e.y, w.level), e.side))
    )
      raised.push(e)
  }
  // A recessed wall or socket can be seen through an open shaft. Project
  // only the nearest segment per edge, using the same ray as hit testing.
  const projected = new Set(faces.map((e) => faceKey(s, cellId(e.x, e.y, w.level), e.side)))
  for (let z = w.level - 1; z >= s.minZ; z--) {
    for (const e of visibleFaces(s, z, x0, y0, x1, y1)) {
      if (e.side === UP) continue
      const key = faceKey(s, cellId(e.x, e.y, w.level), e.side)
      if (projected.has(key)) continue
      const c = terrainColumn(w, e.x, e.y, ws.follow, ws.reveal)
      if (z < c.bed || c.cut || c.top > z + 1.01) continue
      projected.add(key)
      faces.push(e)
      if (e.side !== DOWN) recessed.push(e)
    }
  }
  return { faces, raised, recessed }
}

export function drawStructure({ faces, raised, recessed, joints }: ReturnType<typeof drawGroundFeatures>) {
  for (const list of [recessed, raised])
    for (const { panel: p, x, y, side } of list) {
      tile(x, y)
      if (side === UP) roof(p)
      else wall(p, side)
      ctx.restore()
    }
  drawCorners(joints)
  for (const { panel: p, x, y, side } of faces) {
    if (p.fitting === 'wall' || (side === UP && ws.reveal)) continue
    tile(x, y)
    fitting(side === p.dir ? p : { ...p, dir: side })
    ctx.restore()
  }
  cursor()
}

// The small height tabs identify both ends of each transition. Their
// position on the tile is also the port reserved for that connection.
export function drawJoints(x0: number, y0: number, x1: number, y1: number) {
  const w = game.world
  for (const [key, to] of w.space.joints) {
    const from = Math.floor(key / 6)
    if (heightOf(from) !== w.level) continue
    const { x, y } = siteOf(from)
    if (x < x0 || x > x1 || y < y0 || y > y1) continue
    const d = key % 6,
      rise = heightOf(to) > w.level
    // Keep the bank continuous. Inspect a ramp or enter its layer to read the port.
    if (!rise && d < 4 && w.level === 0 && !(ui.selectedCell?.x === x && ui.selectedCell.y === y)) continue
    tile(x, y)
    ctx.translate(
      d === 1 ? 12 : d === 3 ? -12 : 0,
      d === 0 ? -12 : d === 2 ? 12 : d === UP ? -7 : d === DOWN ? 7 : 0,
    )
    ctx.fillStyle = '#0c1d2c'
    ctx.fillRect(-9, -6, 18, 12)
    ctx.fillStyle = rise ? '#89f1cf' : '#a2cbfb'
    ctx.textAlign = 'center'
    ctx.font = 'bold 9px monospace'
    ctx.fillText((rise ? '↑' : '↓') + heightOf(to), 0, 3, 17)
    ctx.restore()
  }
}
