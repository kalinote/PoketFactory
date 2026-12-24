import { game } from '@/app/session'
import { isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { getTankHost } from '@/buildings/tanks'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building } from '@/core/types/building'
import { DX, DY, INTAKE_BASE_RPM, PIPE_CAP_L, TANK_CAP_L, TANK_MOD_ROLES } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { drawArrow } from '@/rendering/items'
import { getBuildingSprite } from '@/rendering/sprites'
import { ctx, drawRoundedRect } from '@/rendering/surface'
import { getGasCapSL, getGasTotal, getLiquidTotal } from '@/simulation/fluid/properties'
import { ui } from '@/ui/state'
import { getBuildingAt, inBounds } from '@/world/grid'

import { requiredAt } from '@/core/collections'
import type { TileFrame } from './frame'

export function drawPump(b: Building<'pump'>, { px, py, cx, cy }: TileFrame) {
  drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 8)
  ctx.fillStyle = '#1e293b'
  ctx.fill()
  ctx.strokeStyle = '#7dd3fc'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.fillStyle = '#0284c7'
  ctx.beginPath()
  ctx.arc(cx, cy, ui.tileSize * 0.25, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#bae6fd'
  ctx.lineWidth = 1.4
  ctx.stroke()
  ctx.fillStyle = '#e0f2fe'
  ctx.beginPath()
  ctx.arc(cx, cy, ui.tileSize * 0.08, 0, Math.PI * 2)
  ctx.fill()
  ctx.save()
  ctx.translate(cx, cy)
  if ((b.lastWaterLS ?? 0) > 0 && b.powered) ctx.rotate(game.runtime.beltAnimTime * 5)
  ctx.strokeStyle = '#a9e7ff'
  for (let n = 0; n < 3; n++) {
    ctx.beginPath()
    ctx.arc(3, 0, 4, -1.8, 0.55)
    ctx.stroke()
    ctx.rotate((Math.PI * 2) / 3)
  }
  ctx.restore()
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.34,
    cy + DY[b.dir] * ui.tileSize * 0.34,
    b.dir,
    ui.tileSize * 0.14,
    '#fde047',
  )
}

export function drawIntake(b: Building<'intake'>, { px, py, cx, cy, isPreview }: TileFrame) {
  ctx.drawImage(getBuildingSprite('intake'), px, py, ui.tileSize, ui.tileSize)
  ctx.save()
  ctx.translate(cx, cy)
  const actualSp =
    typeof b.actualRpm === 'number'
      ? b.actualRpm / INTAKE_BASE_RPM
      : b.powered && b.powerRatio > 0
        ? b.speedMult || 1
        : 0
  const spin = actualSp > 0.02 && !isPreview ? game.runtime.beltAnimTime * 7.0 * actualSp : 0
  ctx.rotate(spin)
  ctx.fillStyle = b.powered && b.powerRatio > 0 ? '#67e8f9' : '#38bdf8'
  for (let k = 0; k < 3; k++) {
    ctx.save()
    ctx.rotate((k * Math.PI * 2) / 3)
    ctx.beginPath()
    ctx.ellipse(0, -ui.tileSize * 0.135, ui.tileSize * 0.055, ui.tileSize * 0.125, 0.25, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  ctx.fillStyle = '#cffafe'
  ctx.beginPath()
  ctx.arc(0, 0, ui.tileSize * 0.075, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#0e7490'
  ctx.lineWidth = 1.2
  ctx.stroke()
  ctx.restore()
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.34,
    cy + DY[b.dir] * ui.tileSize * 0.34,
    b.dir,
    ui.tileSize * 0.14,
    '#fde047',
  )
  if (b.blowingEnv && b.powered && b.powerRatio > 0 && !isPreview) {
    ctx.save()
    ctx.strokeStyle = 'rgba(103, 232, 249, 0.6)'
    ctx.lineWidth = 1.6
    for (let k = 0; k < 3; k++) {
      const phase = (game.runtime.beltAnimTime * 2.2 + k * 0.33) % 1
      const dist = ui.tileSize * (0.45 + phase * 2.4)
      const wx = cx + DX[b.dir] * dist
      const wy = cy + DY[b.dir] * dist
      const perpX = -DY[b.dir]
      const perpY = DX[b.dir]
      const off = (k - 1) * ui.tileSize * 0.16
      ctx.beginPath()
      ctx.moveTo(wx + perpX * off - DX[b.dir] * 5, wy + perpY * off - DY[b.dir] * 5)
      ctx.lineTo(wx + perpX * off + DX[b.dir] * 5, wy + perpY * off + DY[b.dir] * 5)
      ctx.stroke()
    }
    ctx.restore()
  }
}

export function drawValve(b: Building<'valve'>, { cx, cy }: TileFrame) {
  const half = ui.tileSize / 2 + 0.6
  ctx.save()
  ctx.lineCap = 'butt'
  ctx.strokeStyle = '#64748b'
  ctx.lineWidth = ui.tileSize * 0.38
  ctx.beginPath()
  ctx.moveTo(cx - DX[b.dir] * half, cy - DY[b.dir] * half)
  ctx.lineTo(cx + DX[b.dir] * half, cy + DY[b.dir] * half)
  ctx.stroke()
  ctx.strokeStyle = '#0f172a'
  ctx.lineWidth = ui.tileSize * 0.22
  ctx.beginPath()
  ctx.moveTo(cx - DX[b.dir] * half, cy - DY[b.dir] * half)
  ctx.lineTo(cx + DX[b.dir] * half, cy + DY[b.dir] * half)
  ctx.stroke()
  if (b.fluidType && b.volL > 0.05) {
    const fDef = FLUIDS[b.fluidType] || FLUIDS.water
    ctx.strokeStyle = fDef.color
    ctx.globalAlpha = 0.45 + Math.min(1, b.volL / PIPE_CAP_L) * 0.55
    ctx.lineWidth = ui.tileSize * 0.18
    ctx.beginPath()
    ctx.moveTo(cx - DX[b.dir] * half, cy - DY[b.dir] * half)
    ctx.lineTo(cx + DX[b.dir] * half, cy + DY[b.dir] * half)
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  ctx.fillStyle = b.open ? '#0f766e' : '#7f1d1d'
  ctx.strokeStyle = b.open ? '#2dd4bf' : '#f87171'
  ctx.lineWidth = 1.8
  ctx.beginPath()
  ctx.arc(cx, cy, ui.tileSize * 0.28, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  if (b.open) {
    drawArrow(cx, cy, b.dir, ui.tileSize * 0.15, '#e0f2fe')
  } else {
    ctx.strokeStyle = '#fecaca'
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.moveTo(cx - 5, cy - 5)
    ctx.lineTo(cx + 5, cy + 5)
    ctx.moveTo(cx + 5, cy - 5)
    ctx.lineTo(cx - 5, cy + 5)
    ctx.stroke()
  }
  ctx.restore()
}

export function drawTankExt(b: Building<'tank_ext'>, { x, y, px, py, cx, cy, isPreview }: TileFrame) {
  const host = isPreview ? null : getTankHost(game, x, y)
  const isHP = host && host.b.type === 'hp_tank'
  const rObj = TANK_MOD_ROLES.find((m) => m.id === (b.modRole || 'cap')) || requiredAt(TANK_MOD_ROLES, 0)
  drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 7)
  ctx.fillStyle = isHP ? '#292012' : '#182438'
  ctx.fill()
  ctx.strokeStyle = host ? rObj.color : '#64748b'
  ctx.lineWidth = isHP ? 2.1 : 1.7
  ctx.stroke()
  // Seamless internal bridges to adjacent tank / tank_ext
  if (!isPreview) {
    for (const d of DIRECTIONS) {
      const nx = x + DX[d],
        ny = y + DY[d]
      if (!inBounds(nx, ny)) continue
      const nb = getBuildingAt(game, nx, ny)
      if (nb && (isTankBuilding(nb) || nb.type === 'tank_ext')) {
        ctx.fillStyle = isHP ? '#292012' : '#182438'
        if (d === 0) ctx.fillRect(px + 6, py - 2, ui.tileSize - 12, 6)
        if (d === 1) ctx.fillRect(px + ui.tileSize - 4, py + 6, 6, ui.tileSize - 12)
        if (d === 2) ctx.fillRect(px + 6, py + ui.tileSize - 4, ui.tileSize - 12, 6)
        if (d === 3) ctx.fillRect(px - 2, py + 6, 6, ui.tileSize - 12)
      } else if (!isPortClosed(b, d) && ((b.topPortMask || 0) & (1 << d)) !== 0) {
        const ex = cx + DX[d] * (ui.tileSize * 0.43)
        const ey = cy + DY[d] * (ui.tileSize * 0.43)
        ctx.fillStyle = '#38bdf8'
        ctx.beginPath()
        ctx.arc(ex, ey, 2.7, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
  ctx.fillStyle = host ? rObj.color : '#94a3b8'
  ctx.font = '800 9px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(rObj.id === 'insulate' ? '承压' : rObj.id === 'stir' ? '搅拌' : '扩罐', cx, cy)
}

export function drawTank(b: Building<'tank' | 'hp_tank'>, { px, py, cx, cy }: TileFrame) {
  const isHP = b.type === 'hp_tank'
  ctx.drawImage(getBuildingSprite(b.type), px, py, ui.tileSize, ui.tileSize)
  const gx = px + ui.tileSize * 0.19,
    gy = py + ui.tileSize * 0.16,
    gw = ui.tileSize * 0.62,
    gh = ui.tileSize * 0.68
  const liqL = getLiquidTotal(b.fluids)
  const gasSL = getGasTotal(b.fluids)
  ctx.save()
  drawRoundedRect(gx, gy, gw, gh, 4)
  ctx.clip()
  if (gasSL > 0.1) {
    const gKey =
      Object.keys(b.fluids || {}).find((k) => FLUIDS[k]?.kind === 'gas' && (b.fluids[k] ?? 0) > 0.1) ||
      'steam'
    const gDef = FLUIDS[gKey] || FLUIDS.steam
    const gFill = Math.min(1, gasSL / Math.max(1, getGasCapSL(b.type)))
    ctx.fillStyle = gDef.color
    ctx.globalAlpha = 0.18 + gFill * 0.45
    ctx.fillRect(gx, gy, gw, gh)
  }
  if (liqL > 0.1) {
    const lKey =
      Object.keys(b.fluids || {}).find((k) => FLUIDS[k]?.kind === 'liquid' && (b.fluids[k] ?? 0) > 0.1) ||
      'water'
    const lDef = FLUIDS[lKey] || FLUIDS.water
    const lFill = Math.min(1, liqL / TANK_CAP_L)
    const fh = Math.max(3, gh * lFill)
    ctx.fillStyle = lDef.color
    ctx.globalAlpha = 0.86
    ctx.fillRect(gx, gy + gh - fh, gw, fh)
  }
  const tileAllSolids = [...(b.outputQueue || []), ...(b.solids || [])]
  if (tileAllSolids.length > 0) {
    ctx.globalAlpha = 0.95
    const showS = tileAllSolids.slice(0, 6)
    for (const [si, solid] of showS.entries()) {
      const sDef = ITEMS[solid.type]
      if (!sDef) continue
      ctx.fillStyle = sDef.color || '#cbd5e1'
      ctx.beginPath()
      ctx.arc(gx + 5 + (si % 3) * ((gw - 10) / 2), gy + gh - 4 - Math.floor(si / 3) * 5, 2.3, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.restore()
  if (b.ventOpen) {
    ctx.strokeStyle = b.ventingNow ? '#38bdf8' : '#7dd3fc'
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.moveTo(px + 8, py + 2)
    ctx.lineTo(px + ui.tileSize - 8, py + 2)
    ctx.stroke()
  }
  for (const d of DIRECTIONS) {
    if (!isPortClosed(b, d) && ((b.topPortMask || 0) & (1 << d)) !== 0) {
      const ex = cx + DX[d] * (ui.tileSize * 0.43)
      const ey = cy + DY[d] * (ui.tileSize * 0.43)
      ctx.fillStyle = '#38bdf8'
      ctx.beginPath()
      ctx.arc(ex, ey, 2.7, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  if (isHP) {
    ctx.fillStyle = '#fbbf24'
    ctx.font = '800 8px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('HP', cx, cy)
  }
}

export function drawCompressor(b: Building<'compressor'>, { px, py, cx, cy }: TileFrame) {
  ctx.drawImage(getBuildingSprite('compressor'), px, py, ui.tileSize, ui.tileSize)
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.34,
    cy + DY[b.dir] * ui.tileSize * 0.34,
    b.dir,
    ui.tileSize * 0.15,
    '#fbbf24',
  )
  ctx.fillStyle = '#fde68a'
  ctx.font = '800 9px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('压', cx, cy)
}

export function drawRegulator(b: Building<'regulator'>, { px, py, cx, cy }: TileFrame) {
  ctx.drawImage(getBuildingSprite('regulator'), px, py, ui.tileSize, ui.tileSize)
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.34,
    cy + DY[b.dir] * ui.tileSize * 0.34,
    b.dir,
    ui.tileSize * 0.15,
    '#38bdf8',
  )
  ctx.fillStyle = (b.genKW || 0) > 0 ? '#6ee7b7' : '#cbd5e1'
  ctx.font = '800 11px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(b.throttle ? '节' : 'ϟ', cx, cy)
}

export function drawSteamTrap(b: Building<'steam_trap'>, { px, py, cx, cy }: TileFrame) {
  ctx.drawImage(getBuildingSprite('steam_trap'), px, py, ui.tileSize, ui.tileSize)
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.33,
    cy + DY[b.dir] * ui.tileSize * 0.33,
    b.dir,
    ui.tileSize * 0.14,
    '#38bdf8',
  )
  ctx.fillStyle = '#bae6fd'
  ctx.font = '800 9px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('排液', cx, cy)
}

export function drawVent(b: Building<'vent'>, { px, py, cx, cy, isPreview }: TileFrame) {
  ctx.drawImage(getBuildingSprite('vent'), px, py, ui.tileSize, ui.tileSize)
  if (b.venting && !isPreview) {
    ctx.save()
    const p = (game.runtime.beltAnimTime * 1.4) % 1
    ctx.strokeStyle = `rgba(226, 232, 240, ${(0.55 * (1 - p)).toFixed(2)})`
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(cx, cy, ui.tileSize * (0.14 + p * 0.28), 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }
  ctx.strokeStyle = '#94a3b8'
  ctx.lineWidth = 1.4
  for (let k = -1; k <= 1; k++) {
    ctx.beginPath()
    ctx.moveTo(cx - ui.tileSize * 0.2, cy + k * 4.5)
    ctx.lineTo(cx + ui.tileSize * 0.2, cy + k * 4.5)
    ctx.stroke()
  }
  if (b.venting) {
    const lift = (game.runtime.beltAnimTime * 12) % 8
    ctx.fillStyle = 'rgba(226, 232, 240, 0.45)'
    ctx.beginPath()
    ctx.arc(cx, cy - 4 - lift, 3.5, 0, Math.PI * 2)
    ctx.fill()
  }
}
export function drawMembrane(b: Building<'membrane'>, { cx, cy, isPreview }: TileFrame) {
  const size = ui.tileSize
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(((b.dir - 1) * Math.PI) / 2)
  ctx.drawImage(getBuildingSprite('membrane'), -size / 2, -size / 2, size, size)
  if (!isPreview && b.flux) {
    const phase = (game.runtime.beltAnimTime * 1.8) % 1
    ctx.fillStyle = '#edfffe'
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath()
      ctx.arc((phase - 0.5) * size * 0.36, i * size * 0.164, size * 0.035, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.restore()
  for (const d of [b.dir, rotate(b.dir)]) {
    drawArrow(
      cx + DX[d] * size * 0.38,
      cy + DY[d] * size * 0.38,
      d,
      size * 0.15,
      d === b.dir ? '#9cfff3' : '#ffc274',
    )
  }
}
