import { detail, FINE, OVERVIEW } from './detail'
import { joint } from '@/world/space/lines'
import { cellId } from '@/world/space/geometry'
import { resistanceLength } from '@/data/scale'
import { BELT_SPEED } from '@/data/balance'
import { game } from '@/app/session'
import { isBelt } from '@/buildings/guards'
import { getBeltInputs } from '@/buildings/routing'
import { requiredAt } from '@/core/collections'
import { rotate } from '@/core/directions'
import type { Belt, Direction } from '@/core/types/building'
import { DX, DY } from '@/data/balance'
import { ctx as stage } from '@/rendering/surface'
import { ui } from '@/ui/state'
import { getBuildingAt } from '@/world/grid'

export function strokeBeltGeometry(
  x: number,
  y: number,
  b: Belt,
  inputs: Direction[],
  lineWidth: number,
  color: string,
  capStyle: CanvasLineCap = 'butt',
  ctx = stage,
) {
  const px = x * ui.tileSize
  const py = y * ui.tileSize
  const cx = px + ui.tileSize / 2
  const cy = py + ui.tileSize / 2
  const half = ui.tileSize / 2
  const ox = cx + DX[b.dir] * half
  const oy = cy + DY[b.dir] * half

  ctx.strokeStyle = color
  ctx.lineWidth = lineWidth
  ctx.lineCap = capStyle
  ctx.lineJoin = 'round'

  if (inputs.length === 1) {
    const inDir = requiredAt(inputs, 0)
    const ix = cx + DX[inDir] * half
    const iy = cy + DY[inDir] * half
    ctx.beginPath()
    ctx.moveTo(ix, iy)
    if ((inDir + 2) % 4 === b.dir) {
      ctx.lineTo(ox, oy)
    } else {
      ctx.quadraticCurveTo(cx, cy, ox, oy)
    }
    ctx.stroke()
  } else if (inputs.length === 0) {
    // Standalone or start belt: straight from back-inset to front edge
    const backDir = rotate(b.dir, 2)
    const sx = cx + DX[backDir] * (half * 0.62)
    const sy = cy + DY[backDir] * (half * 0.62)
    ctx.beginPath()
    ctx.moveTo(sx, sy)
    ctx.lineTo(ox, oy)
    ctx.stroke()
  } else {
    // Merge junction: draw each input arm smoothly curving/meeting toward output
    for (const inDir of inputs) {
      const ix = cx + DX[inDir] * half
      const iy = cy + DY[inDir] * half
      ctx.beginPath()
      ctx.moveTo(ix, iy)
      if ((inDir + 2) % 4 === b.dir) {
        ctx.lineTo(ox, oy)
      } else {
        ctx.quadraticCurveTo(cx, cy, ox, oy)
      }
      ctx.stroke()
    }
  }
}

export function drawBeltChevrons(
  x: number,
  y: number,
  b: Belt,
  inputs: Direction[],
  view = game,
  ctx = stage,
) {
  const px = x * ui.tileSize
  const py = y * ui.tileSize
  const cx = px + ui.tileSize / 2
  const cy = py + ui.tileSize / 2
  const half = ui.tileSize / 2
  const slope = joint(view.world.space, cellId(x, y, view.world.level), b.dir) !== undefined
  if (b.stateTag === '轨面浸液') {
    ctx.fillStyle = '#77d1fb'
    ctx.fillRect(cx - 5, cy - 6, 3, 12)
    ctx.fillRect(cx + 2, cy - 6, 3, 12)
    return
  }
  const phase =
    ((view.runtime.beltAnimTime * BELT_SPEED) / (slope ? resistanceLength(view.world.space, b.dir, 1) : 1)) %
    1
  const ox = cx + DX[b.dir] * half
  const oy = cy + DY[b.dir] * half

  // Keep the same animation phase when the second chevron is culled.
  for (let k = 0; k < (detail.level === OVERVIEW ? 1 : 2); k++) {
    const t = (phase + k * 0.5) % 1
    let ax, ay
    if (inputs.length === 1 && (requiredAt(inputs, 0) + 2) % 4 !== b.dir) {
      // Smoothly follow quadratic curve on turns
      const inDir = requiredAt(inputs, 0)
      const ix = cx + DX[inDir] * half
      const iy = cy + DY[inDir] * half
      const mt = 1 - t
      ax = mt * mt * ix + 2 * mt * t * cx + t * t * ox
      ay = mt * mt * iy + 2 * mt * t * cy + t * t * oy
      const tx = 2 * mt * (cx - ix) + 2 * t * (ox - cx)
      const ty = 2 * mt * (cy - iy) + 2 * t * (oy - cy)
      const ang = Math.atan2(ty, tx)
      ctx.save()
      ctx.translate(ax, ay)
      ctx.rotate(ang)
      const sz = ui.tileSize * 0.14
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)'
      ctx.lineWidth = 1.8
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      ctx.moveTo(-sz * 0.6, -sz * 0.9)
      ctx.lineTo(sz * 0.7, 0)
      ctx.lineTo(-sz * 0.6, sz * 0.9)
      ctx.stroke()
      ctx.restore()
      continue
    }
    const off = (t - 0.5) * ui.tileSize * 0.85
    ax = cx + DX[b.dir] * off
    ay = cy + DY[b.dir] * off
    const dir = b.dir
    ctx.save()
    ctx.translate(ax, ay)
    ctx.rotate(((dir - 1) * Math.PI) / 2)
    const sz = ui.tileSize * 0.14
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)'
    ctx.lineWidth = 1.8
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(-sz * 0.6, -sz * 0.9)
    ctx.lineTo(sz * 0.7, 0)
    ctx.lineTo(-sz * 0.6, sz * 0.9)
    ctx.stroke()
    ctx.restore()
  }
}

export function drawBelts(x0: number, y0: number, x1: number, y1: number, view = game, ctx = stage) {
  // 3. Buildings (layer 1: continuous seamless belts, then machines)
  const beltCells = []
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const b = getBuildingAt(view, x, y)
      if (b && isBelt(b)) {
        beltCells.push({ x, y, b, inputs: getBeltInputs(view, x, y) })
      }
    }
  }
  if (beltCells.length > 0) {
    const beltW = ui.tileSize * 0.58
    const railW = beltW + Math.max(4, ui.tileSize * 0.14)
    const treadW = beltW * 0.72
    // Pass A0: outer ceramic insulation casing for insulated_belt (drawn under belt rails so chevrons & items stay crisp)
    const tunnelOuterW = ui.tileSize * 0.84
    const tunnelBodyW = ui.tileSize * 0.76
    for (const c of beltCells) {
      if (c.b.type !== 'insulated_belt') continue
      const cap = c.inputs.length === 0 ? 'round' : 'butt'
      strokeBeltGeometry(c.x, c.y, c.b, c.inputs, tunnelOuterW, '#784918', cap, ctx)
      strokeBeltGeometry(c.x, c.y, c.b, c.inputs, tunnelBodyW, '#b47d3a', cap, ctx)
    }
    if (detail.level >= FINE) {
      ctx.save()
      ctx.translate(-0.85, -0.85)
      for (const c of beltCells) {
        strokeBeltGeometry(
          c.x,
          c.y,
          c.b,
          c.inputs,
          railW,
          '#acc9d6',
          c.inputs.length === 0 ? 'round' : 'butt',
          ctx,
        )
      }
      ctx.restore()
    }
    // Pass A: continuous metallic outer rails
    for (const c of beltCells) {
      strokeBeltGeometry(
        c.x,
        c.y,
        c.b,
        c.inputs,
        railW,
        c.b.type === 'insulated_belt' ? '#64523a' : '#4b5e7e',
        c.inputs.length === 0 ? 'round' : 'butt',
        ctx,
      )
    }
    // Pass B: continuous dark rubber belt body (merges seamlessly across tiles)
    for (const c of beltCells) {
      strokeBeltGeometry(
        c.x,
        c.y,
        c.b,
        c.inputs,
        beltW,
        '#222d42',
        c.inputs.length === 0 ? 'round' : 'butt',
        ctx,
      )
    }
    // Pass C: inner track groove & moving chevrons
    if (detail.level !== OVERVIEW)
      for (const c of beltCells) {
        strokeBeltGeometry(
          c.x,
          c.y,
          c.b,
          c.inputs,
          treadW,
          '#1b2436',
          c.inputs.length === 0 ? 'round' : 'butt',
          ctx,
        )
      }
    for (const c of beltCells) {
      drawBeltChevrons(c.x, c.y, c.b, c.inputs, view, ctx)
    }
  }

  return beltCells
}

export function drawTunnelCovers(beltCells: ReturnType<typeof drawBelts>, ctx = stage) {
  // 4a. Insulated Tunnel Belt Glass Canopy & Geometry-Aware Ceramic Collar Ribs
  if (beltCells.length > 0) {
    const hoodW = ui.tileSize * 0.76
    const glassW = ui.tileSize * 0.46
    const drawCollarAtDir = (cx: number, cy: number, dir: Direction, distFrac: number) => {
      const rx = cx + DX[dir] * ui.tileSize * distFrac
      const ry = cy + DY[dir] * ui.tileSize * distFrac
      const perpX = -DY[dir] * (hoodW * 0.5)
      const perpY = DX[dir] * (hoodW * 0.5)
      ctx.beginPath()
      ctx.moveTo(rx - perpX, ry - perpY)
      ctx.lineTo(rx + perpX, ry + perpY)
      ctx.stroke()
    }
    for (const c of beltCells) {
      if (c.b.type !== 'insulated_belt') continue
      const cap = c.inputs.length === 0 ? 'round' : 'butt'
      ctx.save()
      // Subtle translucent glass sheen over center channel (preserves bright cyan chevrons & items)
      strokeBeltGeometry(c.x, c.y, c.b, c.inputs, glassW, 'rgba(186, 230, 253, 0.14)', cap, ctx)
      // Draw ceramic reinforcing ribs strictly along actual entry/exit belt spans (never floating on corners)
      const cx = (c.x + 0.5) * ui.tileSize
      const cy = (c.y + 0.5) * ui.tileSize
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.82)'
      ctx.lineWidth = Math.max(1.5, ui.tileSize * 0.055)
      ctx.lineCap = 'butt'
      const isCorner = c.inputs.length === 1 && (requiredAt(c.inputs, 0) + 2) % 4 !== c.b.dir
      if (isCorner) {
        drawCollarAtDir(cx, cy, requiredAt(c.inputs, 0), 0.36)
        drawCollarAtDir(cx, cy, c.b.dir, 0.36)
      } else if (c.inputs.length === 0) {
        // Start tile: single collar near exit edge so it doesn't slice the rounded start cap
        drawCollarAtDir(cx, cy, c.b.dir, 0.28)
      } else {
        // Straight or merge tile: collar near exit edge and each incoming edge
        drawCollarAtDir(cx, cy, c.b.dir, 0.32)
        for (const inD of c.inputs) {
          drawCollarAtDir(cx, cy, inD, 0.32)
        }
      }
      ctx.restore()
    }
  }
}
