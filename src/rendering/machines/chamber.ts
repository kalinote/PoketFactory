import { game } from '@/app/session'
import {
  getChamberHost,
  internalChamberWall,
  isChamberDirFuelIn,
  isChamberDirGasOut,
  isChamberDirSolidOut,
} from '@/buildings/chambers'
import { isChamber } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { getPortFilterList } from '@/buildings/ports'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building, Direction } from '@/core/types/building'
import { AMBIENT_TEMP, CHAMBER_MOD_ROLES, DX, DY } from '@/data/balance'
import { getSubstanceInfo } from '@/data/materials'
import { drawArrow } from '@/rendering/items'
import { getBuildingSprite } from '@/rendering/sprites'
import { drawRoundedRect } from '@/rendering/surface'
import { ui } from '@/ui/state'
import { getBuildingAt, inBounds } from '@/world/grid'

import { requiredAt } from '@/core/collections'
import type { TileFrame } from './frame'

export function drawChamber(
  b: Building<'smelter' | 'furnace'>,
  { ctx, x, y, px, py, cx, cy, isPreview }: TileFrame,
) {
  const isFurnace = b.type === 'furnace'
  const paused = b.activeRuleId && b.thermal?.limit && b.thermal.limit !== 'slow'
  const reacting = b.activeRuleId && !paused
  const isBurning = isFurnace && (b.burnTimer || 0) > 0
  const tC = typeof b.chamberTemp === 'number' ? b.chamberTemp : AMBIENT_TEMP
  const isHot = tC >= 400
  const isVeryHot = tC >= 680
  ctx.drawImage(getBuildingSprite(b.type), px, py, ui.tileSize, ui.tileSize)
  drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 7, ctx)
  ctx.fillStyle = 'rgba(0,0,0,0)'
  ctx.fill()
  ctx.strokeStyle = reacting || isBurning ? '#f97316' : isHot ? '#d97706' : isFurnace ? '#9a3412' : '#64748b'
  ctx.lineWidth = 1.8
  ctx.stroke()
  // Chamber core (furnace shows warm brick flame diamond; electric chamber shows round coil core)
  ctx.fillStyle =
    reacting || isBurning
      ? '#fb923c'
      : isVeryHot
        ? '#f97316'
        : isHot
          ? '#b45309'
          : isFurnace
            ? '#7c2d12'
            : '#475569'
  ctx.beginPath()
  ctx.arc(cx, cy, ui.tileSize * 0.2, 0, Math.PI * 2)
  ctx.fill()
  ctx.save()
  ctx.translate(cx, cy)
  if (isFurnace) {
    const flame = isBurning ? 2 * Math.sin(game.runtime.beltAnimTime * 16) : 0
    ctx.fillStyle = isBurning ? '#fff1a1' : '#ec9e6c'
    ctx.beginPath()
    ctx.moveTo(0, -6 - flame)
    ctx.quadraticCurveTo(9, 3, 0, 6)
    ctx.quadraticCurveTo(-7, 5, -4, -3)
    ctx.lineTo(-2, 0)
    ctx.closePath()
    ctx.fill()
  } else {
    ctx.lineWidth = 1.6
    ctx.strokeStyle = reacting ? '#fff0a1' : isHot ? '#ffcc86' : '#a5b5c7'
    ctx.beginPath()
    ctx.moveTo(-5, 2)
    ctx.lineTo(-2, -3)
    ctx.lineTo(1, 3)
    ctx.lineTo(4, -2)
    ctx.stroke()
  }
  if (b.activeRuleId) {
    ctx.lineWidth = 2.2
    ctx.strokeStyle = paused ? '#87d7ff' : '#ffe58b'
    ctx.beginPath()
    ctx.arc(0, 0, 9, -Math.PI / 2, (b.progress * 2 - 0.5) * Math.PI)
    ctx.stroke()
  }
  ctx.restore()
  // Adjacent independent vessels can exchange streams directly.
  const isChamberWall = (dir: Direction) => {
    if (isPreview || dir < 0) return false
    const nx = x + DX[dir],
      ny = y + DY[dir]
    return inBounds(nx, ny) && internalChamberWall(game, b, nx, ny)
  }
  for (const d of DIRECTIONS) {
    if (isPortClosed(b, d) || isChamberWall(d)) continue
    if (isChamberDirSolidOut(b, d)) {
      drawArrow(
        cx + DX[d] * ui.tileSize * 0.33,
        cy + DY[d] * ui.tileSize * 0.33,
        d,
        ui.tileSize * 0.14,
        '#fbbf24',
        ctx,
      )
    } else if (isChamberDirGasOut(b, d)) {
      drawArrow(
        cx + DX[d] * ui.tileSize * 0.33,
        cy + DY[d] * ui.tileSize * 0.33,
        d,
        ui.tileSize * 0.12,
        '#a78bfa',
        ctx,
      )
    } else if (b.type === 'furnace' && isChamberDirFuelIn(b, d)) {
      drawArrow(
        cx + DX[d] * ui.tileSize * 0.34,
        cy + DY[d] * ui.tileSize * 0.34,
        rotate(d, 2),
        ui.tileSize * 0.14,
        '#fb923c',
        ctx,
      )
    }
    const flt = getPortFilterList(b, d)
    if (flt.length > 0 && (isChamberDirSolidOut(b, d) || isChamberDirGasOut(b, d))) {
      const info = getSubstanceInfo(requiredAt(flt, 0))
      ctx.beginPath()
      ctx.arc(cx + DX[d] * ui.tileSize * 0.43, cy + DY[d] * ui.tileSize * 0.43, 2.7, 0, Math.PI * 2)
      ctx.fillStyle = info.color
      ctx.fill()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 0.8
      ctx.stroke()
    }
  }
  if (b.activeRuleId) {
    ctx.fillStyle = paused ? '#87d7ff' : '#fb923c'
    ctx.fillRect(px + 5, py + ui.tileSize - 6, (ui.tileSize - 10) * Math.min(1, b.progress), 3)
  }
}

export function drawChamberExt(
  b: Building<'chamber_ext'>,
  { ctx, x, y, px, py, cx, cy, isPreview }: TileFrame,
) {
  const host = isPreview ? null : getChamberHost(game, x, y)
  const tC = host ? (host.b.chamberTemp ?? AMBIENT_TEMP) : AMBIENT_TEMP
  const role =
    CHAMBER_MOD_ROLES.find((m) => m.id === (b.modRole || 'port')) || requiredAt(CHAMBER_MOD_ROLES, 0)
  // Draw seamless connector bridges to adjacent smelter/chamber_ext tiles
  if (!isPreview) {
    ctx.fillStyle = tC >= 400 ? '#3b180a' : '#232833'
    for (const d of DIRECTIONS) {
      const nx = x + DX[d],
        ny = y + DY[d]
      if (inBounds(nx, ny) && isChamberTileAt(nx, ny)) {
        if (d === 0) ctx.fillRect(px + 5, py - 2, ui.tileSize - 10, 8)
        if (d === 1) ctx.fillRect(px + ui.tileSize - 6, py + 5, 8, ui.tileSize - 10)
        if (d === 2) ctx.fillRect(px + 5, py + ui.tileSize - 6, ui.tileSize - 10, 8)
        if (d === 3) ctx.fillRect(px - 2, py + 5, 8, ui.tileSize - 10)
      }
    }
  }
  drawRoundedRect(px + 3, py + 3, ui.tileSize - 6, ui.tileSize - 6, 6, ctx)
  ctx.fillStyle = tC >= 680 ? '#3b180a' : tC >= 400 ? '#33221a' : '#1e2532'
  ctx.fill()
  ctx.strokeStyle = host ? role.color : '#64748b'
  ctx.lineWidth = 1.7
  ctx.stroke()
  const isExtWall = (dir: Direction) => {
    if (isPreview || dir < 0) return false
    const nx = x + DX[dir],
      ny = y + DY[dir]
    return inBounds(nx, ny) && isChamberTileAt(nx, ny)
  }
  for (const d of DIRECTIONS) {
    if (isPortClosed(b, d) || isExtWall(d)) continue
    if (isChamberDirFuelIn(b, d)) {
      drawArrow(
        cx + DX[d] * ui.tileSize * 0.34,
        cy + DY[d] * ui.tileSize * 0.34,
        rotate(d, 2),
        ui.tileSize * 0.14,
        '#fb923c',
        ctx,
      )
    } else if (isChamberDirSolidOut(b, d)) {
      drawArrow(
        cx + DX[d] * ui.tileSize * 0.33,
        cy + DY[d] * ui.tileSize * 0.33,
        d,
        ui.tileSize * 0.14,
        '#fbbf24',
        ctx,
      )
    } else if (isChamberDirGasOut(b, d)) {
      drawArrow(
        cx + DX[d] * ui.tileSize * 0.33,
        cy + DY[d] * ui.tileSize * 0.33,
        d,
        ui.tileSize * 0.12,
        '#a78bfa',
        ctx,
      )
    }
    const flt = getPortFilterList(b, d)
    if (flt.length > 0 && (isChamberDirSolidOut(b, d) || isChamberDirGasOut(b, d))) {
      const info = getSubstanceInfo(requiredAt(flt, 0))
      ctx.beginPath()
      ctx.arc(cx + DX[d] * ui.tileSize * 0.43, cy + DY[d] * ui.tileSize * 0.43, 2.7, 0, Math.PI * 2)
      ctx.fillStyle = info.color
      ctx.fill()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 0.8
      ctx.stroke()
    }
  }
  ctx.fillStyle = role.color
  ctx.font = '800 9px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(role.id === 'catalyst' ? '催化' : role.id === 'insulate' ? '保温' : '扩腔', cx, cy)
}

function isChamberTileAt(x: number, y: number) {
  const neighbor = getBuildingAt(game, x, y)
  return isChamber(neighbor) || neighbor?.type === 'chamber_ext'
}
