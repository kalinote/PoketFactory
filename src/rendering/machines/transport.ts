import { game } from '@/app/session'
import { getBridgeAxisInfo } from '@/buildings/connections'
import { storageItemKey, storageItemTemp } from '@/buildings/items'
import { getEffectiveStorageOutMask } from '@/buildings/storage'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building } from '@/core/types/building'
import {
  BOTTLER_GAS_SL,
  BOTTLER_LIQ_L,
  DX,
  DY,
  PACKER_DEFAULT_COUNT,
  PACKER_DEFAULT_INTERVAL,
  PACKER_MAX_ITEMS,
  STORAGE_CAP,
} from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { drawArrow, drawItem } from '@/rendering/items'
import { getBuildingSprite } from '@/rendering/sprites'
import { drawRoundedRect } from '@/rendering/surface'
import { getFluidMapKind, getFluidTotal } from '@/simulation/fluid/properties'
import { ui } from '@/ui/state'

import type { TileFrame } from './frame'

export function drawPacker(b: Building<'packer'>, { ctx, px, py, cx, cy }: TileFrame) {
  const isUnpack = b.mode === 'unpack'
  drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 7, ctx)
  ctx.fillStyle = isUnpack ? '#1e293b' : '#292218'
  ctx.fill()
  ctx.strokeStyle = isUnpack ? '#38bdf8' : '#f59e0b'
  ctx.lineWidth = 2
  ctx.stroke()
  // Inner crate press frame
  drawRoundedRect(
    px + ui.tileSize * 0.2,
    py + ui.tileSize * 0.2,
    ui.tileSize * 0.6,
    ui.tileSize * 0.52,
    4,
    ctx,
  )
  ctx.fillStyle = isUnpack ? '#0c4a6e' : '#78350f'
  ctx.fill()
  ctx.strokeStyle = isUnpack ? '#7dd3fc' : '#fbbf24'
  ctx.lineWidth = 1.2
  ctx.stroke()
  ctx.fillStyle = '#f8fafc'
  ctx.font = `700 ${Math.max(9, Math.round(ui.tileSize * 0.25))}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const cnt = isUnpack ? (b.outQueue ? b.outQueue.length : 0) : b.buf ? b.buf.length : 0
  ctx.fillText(isUnpack ? `拆${cnt > 0 ? cnt : ''}` : `包${cnt}`, cx, cy - ui.tileSize * 0.04)
  // Progress bar along bottom
  const barW = ui.tileSize * 0.64
  const bx = cx - barW / 2,
    by = py + ui.tileSize * 0.77
  ctx.fillStyle = 'rgba(15,23,42,0.85)'
  ctx.fillRect(bx, by, barW, 4)
  let fillR: number
  if (isUnpack) fillR = Math.min(1, cnt / PACKER_MAX_ITEMS)
  else if (b.packPolicy === 'timer')
    fillR =
      cnt > 0
        ? Math.min(1, (b.packTimer || 0) / Math.max(0.5, b.packIntervalSec || PACKER_DEFAULT_INTERVAL))
        : 0
  else fillR = Math.min(1, cnt / Math.max(1, b.packTargetCount || PACKER_DEFAULT_COUNT))
  ctx.fillStyle = isUnpack ? '#38bdf8' : b.packPolicy === 'timer' ? '#fbbf24' : '#34d399'
  ctx.fillRect(bx, by, barW * fillR, 4)
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.36,
    cy + DY[b.dir] * ui.tileSize * 0.36,
    b.dir,
    ui.tileSize * 0.14,
    isUnpack ? '#7dd3fc' : '#fde047',
    ctx,
  )
}

export function drawBottler(b: Building<'bottler'>, { ctx, px, py, cx, cy }: TileFrame) {
  const isEmpty = b.mode === 'empty'
  drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 7, ctx)
  ctx.fillStyle = isEmpty ? '#1b2638' : '#132a36'
  ctx.fill()
  ctx.strokeStyle = isEmpty ? '#a78bfa' : '#22d3ee'
  ctx.lineWidth = 2
  ctx.stroke()
  const fMap = b.fluids
  const fTot = getFluidTotal(fMap)
  const fKind = fTot > 0.005 ? getFluidMapKind(fMap) : null
  const cap = fKind === 'gas' ? BOTTLER_GAS_SL : BOTTLER_LIQ_L
  const fillR = fKind ? Math.min(1, fTot / cap) : 0
  const pCol = (b.fluidType && FLUIDS[b.fluidType]?.color) || (isEmpty ? '#c084fc' : '#38bdf8')
  // Cylinder chamber gauge
  const cw = ui.tileSize * 0.44,
    ch = ui.tileSize * 0.5
  drawRoundedRect(cx - cw / 2, cy - ch / 2 - ui.tileSize * 0.04, cw, ch, 4, ctx)
  ctx.fillStyle = '#0f172a'
  ctx.fill()
  if (fillR > 0.01) {
    ctx.fillStyle = pCol
    const fh = ch * fillR
    ctx.fillRect(cx - cw / 2 + 2, cy + ch / 2 - ui.tileSize * 0.04 - fh, cw - 4, fh)
  }
  ctx.strokeStyle = '#94a3b8'
  ctx.lineWidth = 1.2
  drawRoundedRect(cx - cw / 2, cy - ch / 2 - ui.tileSize * 0.04, cw, ch, 4, ctx)
  ctx.stroke()
  ctx.fillStyle = '#f8fafc'
  ctx.font = `700 ${Math.max(8, Math.round(ui.tileSize * 0.22))}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(isEmpty ? '卸罐' : '灌装', cx, cy + ui.tileSize * 0.3)
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.36,
    cy + DY[b.dir] * ui.tileSize * 0.36,
    b.dir,
    ui.tileSize * 0.14,
    isEmpty ? '#c084fc' : '#fde047',
    ctx,
  )
}

export function drawStorage(b: Building<'storage'>, { ctx, x, y, px, py, cx, cy, isPreview }: TileFrame) {
  ctx.drawImage(getBuildingSprite('storage'), px, py, ui.tileSize, ui.tileSize)

  // Inner crate recess
  drawRoundedRect(px + 5, py + 5, ui.tileSize - 10, ui.tileSize - 10, 4, ctx)
  ctx.fillStyle = '#1c1917'
  ctx.fill()

  // Output arrows on all enabled output sides
  const effOut = isPreview ? 1 << (b.dir & 3) : getEffectiveStorageOutMask(game, x, y, b)
  for (const d of DIRECTIONS) {
    if (effOut & (1 << d)) {
      drawArrow(
        cx + DX[d] * ui.tileSize * 0.35,
        cy + DY[d] * ui.tileSize * 0.35,
        d,
        ui.tileSize * 0.13,
        b.outPaused ? '#64748b' : '#fbbf24',
        ctx,
      )
    }
  }

  // Show icon of stored item if non-empty, else subtle crate cross
  if (b.items[0]) {
    drawItem(
      cx,
      cy - 1,
      storageItemKey(b.items[0]),
      0.72,
      storageItemTemp(b.items[0]),
      b.items[0]?.mat || null,
      ctx,
    )
  } else {
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)'
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(px + 9, py + 9)
    ctx.lineTo(px + ui.tileSize - 9, py + ui.tileSize - 9)
    ctx.moveTo(px + ui.tileSize - 9, py + 9)
    ctx.lineTo(px + 9, py + ui.tileSize - 9)
    ctx.stroke()
  }

  // Capacity fill bar at bottom
  if (b.items[0]) {
    const fillRatio = Math.min(1, b.items.length / STORAGE_CAP)
    ctx.fillStyle = fillRatio >= 0.99 ? '#f87171' : fillRatio >= 0.75 ? '#fbbf24' : '#38bdf8'
    ctx.fillRect(px + 5, py + ui.tileSize - 6, (ui.tileSize - 10) * fillRatio, 3)
  }
}

export function drawMerger(b: Building<'merger'>, { ctx, px, py, cx, cy }: TileFrame) {
  drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 6, ctx)
  ctx.fillStyle = '#134e4a'
  ctx.fill()
  ctx.strokeStyle = '#2dd4bf'
  ctx.lineWidth = 1.6
  ctx.stroke()
  // Output arrow at front
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.24,
    cy + DY[b.dir] * ui.tileSize * 0.24,
    b.dir,
    ui.tileSize * 0.17,
    '#99f6e4',
    ctx,
  )
  // 3 input chevrons pointing inward
  const inDirs = [rotate(b.dir, 3), rotate(b.dir, 2), rotate(b.dir, 1)]
  for (const idir of inDirs) {
    drawArrow(
      cx + DX[idir] * ui.tileSize * 0.27,
      cy + DY[idir] * ui.tileSize * 0.27,
      (idir + 2) % 4,
      ui.tileSize * 0.1,
      '#5eead4',
      ctx,
    )
  }
}

export function drawBridge(b: Building<'bridge'>, { ctx, x, y, px, py, cx, cy, isPreview }: TileFrame) {
  const ns = isPreview ? { mode: 'empty', color: '#60a5fa' } : getBridgeAxisInfo(game, x, y, 0)
  const ew = isPreview ? { mode: 'empty', color: '#38bdf8' } : getBridgeAxisInfo(game, x, y, 1)
  // Base junction pad
  drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 6, ctx)
  ctx.fillStyle = '#131d2f'
  ctx.fill()
  ctx.strokeStyle = '#475569'
  ctx.lineWidth = 1.4
  ctx.stroke()

  // Underpass: East-West (horizontal) channel
  const hH = ui.tileSize * 0.28
  ctx.fillStyle = ew.mode === 'empty' || ew.mode === 'open' ? '#1e293b' : '#0f172a'
  ctx.fillRect(px + 2, cy - hH / 2, ui.tileSize - 4, hH)
  ctx.strokeStyle = ew.color
  ctx.lineWidth = ew.mode === 'high' ? 2.4 : 1.8
  ctx.beginPath()
  ctx.moveTo(px + 2, cy - hH / 2)
  ctx.lineTo(px + ui.tileSize - 2, cy - hH / 2)
  ctx.moveTo(px + 2, cy + hH / 2)
  ctx.lineTo(px + ui.tileSize - 2, cy + hH / 2)
  ctx.stroke()
  if (ew.mode === 'low' || ew.mode === 'high') {
    ctx.fillStyle = ew.color
    ctx.globalAlpha = b.ewPulse > 0 ? 0.72 : 0.35
    ctx.fillRect(px + 3, cy - hH * 0.32, ui.tileSize - 6, hH * 0.64)
    ctx.globalAlpha = 1
  } else if (ew.mode === 'belt' && b.ewPulse > 0) {
    ctx.fillStyle = b.ewColor || '#60a5fa'
    ctx.beginPath()
    ctx.arc(cx, cy, 3.2, 0, Math.PI * 2)
    ctx.fill()
  }

  // Overpass: North-South (vertical) bridge deck with dark shadow gap
  const vW = ui.tileSize * 0.34
  ctx.fillStyle = '#090f1c'
  ctx.fillRect(cx - vW / 2 - 2, py + 1, vW + 4, ui.tileSize - 2)
  ctx.fillStyle = ns.mode === 'empty' || ns.mode === 'open' ? '#243249' : '#162238'
  ctx.fillRect(cx - vW / 2, py + 2, vW, ui.tileSize - 4)
  ctx.strokeStyle = ns.color
  ctx.lineWidth = ns.mode === 'high' ? 2.4 : 1.8
  ctx.beginPath()
  ctx.moveTo(cx - vW / 2, py + 2)
  ctx.lineTo(cx - vW / 2, py + ui.tileSize - 2)
  ctx.moveTo(cx + vW / 2, py + 2)
  ctx.lineTo(cx + vW / 2, py + ui.tileSize - 2)
  ctx.stroke()
  if (ns.mode === 'low' || ns.mode === 'high') {
    ctx.fillStyle = ns.color
    ctx.globalAlpha = b.nsPulse > 0 ? 0.78 : 0.42
    ctx.fillRect(cx - vW * 0.3, py + 3, vW * 0.6, ui.tileSize - 6)
    ctx.globalAlpha = 1
  } else if (ns.mode === 'belt' && b.nsPulse > 0) {
    ctx.fillStyle = b.nsColor || '#60a5fa'
    ctx.beginPath()
    ctx.arc(cx, cy, 3.2, 0, Math.PI * 2)
    ctx.fill()
  }

  // Subtle cross overpass arch rails in center
  ctx.strokeStyle = '#94a3b8'
  ctx.lineWidth = 1
  ctx.strokeRect(cx - vW / 2, cy - hH / 2, vW, hH)
  if (ns.mode === 'mismatch' || ew.mode === 'mismatch') {
    ctx.fillStyle = '#ef4444'
    ctx.beginPath()
    ctx.arc(cx, cy, 3.6, 0, Math.PI * 2)
    ctx.fill()
  }
}

export function drawSplitter(b: Building<'splitter'>, { ctx, px, py, cx, cy }: TileFrame) {
  drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 6, ctx)
  ctx.fillStyle = '#312e81'
  ctx.fill()
  ctx.strokeStyle = '#818cf8'
  ctx.lineWidth = 1.6
  ctx.stroke()
  drawArrow(cx, cy, b.dir, ui.tileSize * 0.19, '#e0e7ff', ctx)
  drawArrow(
    cx + DX[rotate(b.dir, 1)] * ui.tileSize * 0.26,
    cy + DY[rotate(b.dir, 1)] * ui.tileSize * 0.26,
    rotate(b.dir, 1),
    ui.tileSize * 0.12,
    '#a5b4fc',
    ctx,
  )
  drawArrow(
    cx + DX[rotate(b.dir, 3)] * ui.tileSize * 0.26,
    cy + DY[rotate(b.dir, 3)] * ui.tileSize * 0.26,
    rotate(b.dir, 3),
    ui.tileSize * 0.12,
    '#a5b4fc',
    ctx,
  )
}
