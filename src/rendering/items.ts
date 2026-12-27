import { mineralPiece } from './deposits'
import type { Material } from '@/core/types/material'
import type { Belt, Building } from '@/core/types/building'
import { direction } from '@/core/directions'
import { AMBIENT_TEMP, DX, DY } from '@/data/balance'
import { ITEMS } from '@/data/items'
import { ctx as stage, drawRoundedRect } from '@/rendering/surface'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { ui } from '@/ui/state'

export function drawArrow(cx: number, cy: number, dir: number, size: number, color: string, ctx = stage) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(((dir - 1) * Math.PI) / 2)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(size, 0)
  ctx.lineTo(-size * 0.65, -size * 0.7)
  ctx.lineTo(-size * 0.25, 0)
  ctx.lineTo(-size * 0.65, size * 0.7)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

export function drawCargo(x: number, y: number, b: Belt | Building<'splitter'>, ctx = stage) {
  if (!b.item) return
  const { progress, fromDir, type, temp, mat } = b.item
  // Travel from the entering edge to the centre, then towards the output.
  const d = progress < 0.5 ? direction(fromDir) : b.dir
  const offset = Math.abs(progress - 0.5)
  drawItem(
    (x + 0.5 + DX[d] * offset) * ui.tileSize,
    (y + 0.5 + DY[d] * offset) * ui.tileSize,
    type,
    1,
    temp,
    mat ?? null,
    ctx,
  )
}

export function drawItem(
  cx: number,
  cy: number,
  itemType: string,
  scale = 1,
  tempC = AMBIENT_TEMP,
  mat: Material | null = null,
  ctx = stage,
) {
  const def = ITEMS[itemType]
  if (!def) return
  const r = ui.tileSize * 0.23 * scale
  ctx.save()
  ctx.translate(cx, cy)
  // Subtle warm thermal glow for hot items (e.g. freshly smelted ingots)
  if (tempC >= 200) {
    const heat = Math.min(1, (tempC - 200) / 800)
    ctx.fillStyle = `rgba(249, 115, 22, ${(0.22 + heat * 0.35).toFixed(2)})`
    ctx.beginPath()
    ctx.arc(0, 0, r * 1.48, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = mat && mat.color ? mat.color : def.color
  ctx.strokeStyle = def.stroke
  ctx.lineWidth = 1.6

  const ore = def.shape === 'ore' || def.shape === 'coal'
  const fragment = ore && (!mat?.color || mat.color === def.color) && mineralPiece(itemType)
  if (fragment) {
    ctx.drawImage(fragment, -r * 1.26, -r * 1.26, r * 2.52, r * 2.52)
  } else if (ore) {
    ctx.beginPath()
    ctx.moveTo(0, -r)
    ctx.lineTo(r * 0.9, -r * 0.3)
    ctx.lineTo(r * 0.7, r * 0.85)
    ctx.lineTo(-r * 0.75, r * 0.75)
    ctx.lineTo(-r * 0.95, -r * 0.2)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#0006'
    ctx.beginPath()
    ctx.moveTo(-r * 0.75, r * 0.75)
    ctx.lineTo(0, 0)
    ctx.lineTo(r * 0.9, -r * 0.3)
    ctx.lineTo(r * 0.7, r * 0.85)
    ctx.fill()
    ctx.fillStyle = '#ffffff70'
    ctx.beginPath()
    ctx.moveTo(-r * 0.95, -r * 0.2)
    ctx.lineTo(0, -r)
    ctx.lineTo(0, 0)
    ctx.fill()
    if (def.shape === 'coal') {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.3)'
      ctx.beginPath()
      ctx.arc(-r * 0.2, -r * 0.2, r * 0.25, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (def.shape === 'ingot') {
    drawRoundedRect(-r * 1.05, -r * 0.65, r * 2.1, r * 1.3, 3, ctx)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = 'rgba(255,255,255,0.35)'
    ctx.fillRect(-r * 0.7, -r * 0.35, r * 1.4, r * 0.28)
  } else if (def.shape === 'gear') {
    ctx.beginPath()
    for (let i = 0; i < 32; i++) {
      const a = (i * Math.PI) / 16
      const radius = i % 4 < 2 ? r : r * 0.74
      ctx.lineTo(Math.cos(a) * radius, Math.sin(a) * radius)
    }
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#0f172a'
    ctx.beginPath()
    ctx.arc(0, 0, r * 0.38, 0, Math.PI * 2)
    ctx.fill()
  } else if (def.shape === 'circuit') {
    drawRoundedRect(-r * 0.95, -r * 0.95, r * 1.9, r * 1.9, 3, ctx)
    ctx.fill()
    ctx.stroke()
    ctx.strokeStyle = '#fde047'
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.moveTo(-r * 0.5, 0)
    ctx.lineTo(0, 0)
    ctx.lineTo(0, -r * 0.5)
    ctx.stroke()
    ctx.fillStyle = '#0f172a'
    ctx.fillRect(-r * 0.25, -r * 0.25, r * 0.5, r * 0.5)
  } else if (def.shape === 'core') {
    ctx.beginPath()
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 6
      const px = Math.cos(a) * r * 1.08
      const py = Math.sin(a) * r * 1.08
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#e0f2fe'
    ctx.beginPath()
    ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2)
    ctx.fill()
  } else if (def.shape === 'package') {
    drawRoundedRect(-r * 1.05, -r * 0.95, r * 2.1, r * 1.9, 3, ctx)
    ctx.fill()
    ctx.stroke()
    // Cross strapping bands
    ctx.strokeStyle = '#fde68a'
    ctx.lineWidth = Math.max(1.2, r * 0.22)
    ctx.beginPath()
    ctx.moveTo(-r * 1.0, 0)
    ctx.lineTo(r * 1.0, 0)
    ctx.moveTo(0, -r * 0.9)
    ctx.lineTo(0, r * 0.9)
    ctx.stroke()
    const cnt = mat && mat.kind === 'package' && Array.isArray(mat.items) ? mat.items.length : 0
    if (cnt > 0 && r >= 5) {
      ctx.fillStyle = '#0f172a'
      ctx.fillRect(-r * 0.58, -r * 0.48, r * 1.16, r * 0.96)
      ctx.fillStyle = '#fef3c7'
      ctx.font = `700 ${Math.max(8, Math.round(r * 0.88))}px monospace`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(cnt), 0, 0.5)
    }
  } else if (def.shape === 'canister') {
    const evC = mat && mat.kind === 'canister' ? evalSolidEntity({ type: 'canister', mat }) : null
    ctx.fillStyle = evC && evC.color ? evC.color : def.color
    // Cylindrical pressurized bottle body
    drawRoundedRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.62, r * 0.36, ctx)
    ctx.fill()
    ctx.stroke()
    // Metallic neck/cap
    ctx.fillStyle = '#e2e8f0'
    ctx.fillRect(-r * 0.34, -r * 1.08, r * 0.68, r * 0.38)
    ctx.strokeRect(-r * 0.34, -r * 1.08, r * 0.68, r * 0.38)
    // Glass highlight stripe
    ctx.fillStyle = 'rgba(255,255,255,0.42)'
    ctx.fillRect(-r * 0.44, -r * 0.42, r * 0.24, r * 0.98)
  }
  ctx.restore()
}
