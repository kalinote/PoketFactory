import { game } from '@/app/session'
import { liquidOutlet } from '@/data/electrochem'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import { DX, DY } from '@/data/balance'
import { COAL_BURN_TIME } from '@/data/buildings'
import { drawArrow } from '@/rendering/items'
import { getBuildingSprite } from '@/rendering/sprites'
import { ctx, drawRoundedRect } from '@/rendering/surface'
import { getFluidTotal, getPrimaryFluidKey } from '@/simulation/fluid/properties'
import { ui } from '@/ui/state'

import type { TileFrame } from './frame'

export function drawCell(b: Building<'cell'>, { px, py, cx, cy }: TileFrame) {
  const gen = b.genKW || 0
  ctx.drawImage(getBuildingSprite('cell'), px, py, ui.tileSize, ui.tileSize)
  const elTot = getFluidTotal(b.electrolyte || {})
  const elKey = getPrimaryFluidKey(b.electrolyte || {}) || 'h2so4'
  if (elTot > 0.02) {
    const frac = Math.min(1, elTot / 20)
    const winH = ui.tileSize * 0.44
    const fillH = Math.max(ui.tileSize * 0.08, winH * frac)
    ctx.fillStyle = elKey === 'h2so4' ? 'rgba(163, 230, 53, 0.55)' : 'rgba(56, 189, 248, 0.55)'
    ctx.fillRect(px + ui.tileSize * 0.24, py + ui.tileSize * 0.72 - fillH, ui.tileSize * 0.52, fillH)
  }
  const anT = b.anode[0]?.type
  const caT = b.cathode[0]?.type
  ctx.fillStyle = anT === 'lead_ingot' ? '#818cf8' : anT === 'pbso4' ? '#e2e8f0' : anT ? '#cbd5e1' : '#334155'
  ctx.fillRect(px + ui.tileSize * 0.28, py + ui.tileSize * 0.3, ui.tileSize * 0.1, ui.tileSize * 0.38)
  ctx.fillStyle = caT === 'pbo2' ? '#9a3412' : caT === 'pbso4' ? '#e2e8f0' : caT ? '#f59e0b' : '#334155'
  ctx.fillRect(px + ui.tileSize * 0.62, py + ui.tileSize * 0.3, ui.tileSize * 0.1, ui.tileSize * 0.38)
  const chKW = b.chargeKW || 0
  if (gen > 0 || chKW > 0) {
    ctx.save()
    ctx.globalAlpha = 0.75 + 0.25 * Math.sin(game.runtime.beltAnimTime * 7)
    ctx.fillStyle = chKW > 0 ? '#38bdf8' : '#fde047'
    ctx.font = `700 ${Math.max(10, Math.round(ui.tileSize * 0.3))}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(chKW > 0 ? '+' : 'ϟ', cx, cy + ui.tileSize * 0.02)
    ctx.restore()
  }
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.36,
    cy + DY[b.dir] * ui.tileSize * 0.36,
    b.dir,
    ui.tileSize * 0.13,
    b.cellMode === 'electrolysis' ? '#fa9bd5' : '#a3e635',
  )
  const side = liquidOutlet(b)
  if (side !== b.dir)
    drawArrow(
      cx + DX[side] * ui.tileSize * 0.36,
      cy + DY[side] * ui.tileSize * 0.36,
      side,
      ui.tileSize * 0.13,
      '#7dd3fc',
    )
}

export function drawTurbine(b: Building<'turbine'>, { px, py, cx, cy, isPreview }: TileFrame) {
  const gen = b.genKW || 0
  ctx.drawImage(getBuildingSprite('turbine'), px, py, ui.tileSize, ui.tileSize)
  if (gen > 0) {
    ctx.save()
    ctx.globalAlpha = 0.22 + 0.14 * Math.sin(game.runtime.beltAnimTime * 6)
    ctx.fillStyle = '#34d399'
    ctx.beginPath()
    ctx.arc(cx, cy, ui.tileSize * 0.28, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  ctx.save()
  ctx.translate(cx, cy)
  const spin = gen > 0 && !isPreview ? game.runtime.beltAnimTime * (4 + Math.min(12, gen * 0.1)) : 0
  ctx.rotate(spin)
  ctx.strokeStyle = gen > 0 ? '#6ee7b7' : '#94a3b8'
  ctx.lineWidth = 2.0
  for (const k of DIRECTIONS) {
    const ang = (k * Math.PI) / 2
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(Math.cos(ang) * ui.tileSize * 0.24, Math.sin(ang) * ui.tileSize * 0.24)
    ctx.stroke()
  }
  ctx.fillStyle = gen > 0 ? '#fde047' : '#cbd5e1'
  ctx.beginPath()
  ctx.arc(0, 0, ui.tileSize * 0.08, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.34,
    cy + DY[b.dir] * ui.tileSize * 0.34,
    b.dir,
    ui.tileSize * 0.14,
    '#38bdf8',
  )
}

export function drawHydroTurbine(b: Building<'hydro_turbine'>, { px, py, cx, cy, isPreview }: TileFrame) {
  const gen = b.genKW || 0
  ctx.drawImage(getBuildingSprite('hydro_turbine'), px, py, ui.tileSize, ui.tileSize)
  if (gen > 0) {
    ctx.save()
    ctx.globalAlpha = 0.22 + 0.14 * Math.sin(game.runtime.beltAnimTime * 5.5)
    ctx.fillStyle = '#38bdf8'
    ctx.beginPath()
    ctx.arc(cx, cy, ui.tileSize * 0.28, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  ctx.save()
  ctx.translate(cx, cy)
  const spin = gen > 0 && !isPreview ? game.runtime.beltAnimTime * (3.5 + Math.min(10, gen * 0.12)) : 0
  ctx.rotate(spin)
  ctx.strokeStyle = gen > 0 ? '#7dd3fc' : '#64748b'
  ctx.lineWidth = 2.2
  for (let k = 0; k < 6; k++) {
    const ang = (k * Math.PI) / 3
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(Math.cos(ang) * ui.tileSize * 0.24, Math.sin(ang) * ui.tileSize * 0.24)
    ctx.stroke()
  }
  ctx.fillStyle = gen > 0 ? '#fde047' : '#bae6fd'
  ctx.beginPath()
  ctx.arc(0, 0, ui.tileSize * 0.08, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.34,
    cy + DY[b.dir] * ui.tileSize * 0.34,
    b.dir,
    ui.tileSize * 0.14,
    '#38bdf8',
  )
}

export function drawSolar({ px, py }: TileFrame) {
  ctx.drawImage(getBuildingSprite('solar'), px, py, ui.tileSize, ui.tileSize)
}

export function drawCoalGen(b: Building<'coal_gen'>, { px, py, cx, cy }: TileFrame) {
  drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 7)
  ctx.fillStyle = b.burning ? '#3f1d0b' : '#1f2937'
  ctx.fill()
  ctx.strokeStyle = b.burning ? '#f59e0b' : '#64748b'
  ctx.lineWidth = 1.8
  ctx.stroke()
  ctx.fillStyle = b.burning ? '#fbbf24' : '#475569'
  ctx.beginPath()
  ctx.arc(cx, cy, ui.tileSize * 0.22, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#0f172a'
  ctx.font = `800 ${Math.round(ui.tileSize * 0.28)}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('ϟ', cx, cy + 0.5)
  if (b.burning) {
    ctx.fillStyle = '#fbbf24'
    ctx.fillRect(
      px + 5,
      py + ui.tileSize - 6,
      (ui.tileSize - 10) * Math.max(0, b.burnTimer / COAL_BURN_TIME),
      3,
    )
  }
}

export function drawRelay({ px, py, cx, cy }: TileFrame) {
  ctx.drawImage(getBuildingSprite('relay'), px, py, ui.tileSize, ui.tileSize)
  ctx.strokeStyle = '#7dd3fc'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.arc(cx, cy, ui.tileSize * 0.24, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = '#38bdf8'
  ctx.beginPath()
  ctx.arc(cx, cy, ui.tileSize * 0.1, 0, Math.PI * 2)
  ctx.fill()
}

export function drawTerminal({ px, py, cx, cy }: TileFrame) {
  ctx.drawImage(getBuildingSprite('terminal'), px, py, ui.tileSize, ui.tileSize)
  ctx.save()
  ctx.translate(cx, cy)
  ctx.fillStyle = '#ffda71'
  ctx.beginPath()
  ctx.moveTo(3, -9)
  ctx.lineTo(-7, 1)
  ctx.lineTo(-1, 1)
  ctx.lineTo(-3, 9)
  ctx.lineTo(7, -1)
  ctx.lineTo(1, -1)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}
