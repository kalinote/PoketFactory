import { game } from '@/app/session'
import { isPortClosed } from '@/buildings/masks'
import { getGasSepOutMask, getPortFilterList } from '@/buildings/ports'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building } from '@/core/types/building'
import { AMBIENT_TEMP, DX, DY, MINER_TIME } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { drawArrow, drawItem } from '@/rendering/items'
import { getBuildingSprite } from '@/rendering/sprites'
import { ui } from '@/ui/state'

import { isDirection } from '@/core/directions'
import type { TileFrame } from './frame'

export function drawHeatExchanger(b: Building<'heat_exchanger'>, { ctx, px, py, cx, cy }: TileFrame) {
  const tC = typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP
  ctx.drawImage(getBuildingSprite('heat_exchanger'), px, py, ui.tileSize, ui.tileSize)
  if (b.isolated) {
    for (const i of [0, 1]) {
      const channel = b.channels?.[i]
      const color = i === 0 ? '#58bfee' : '#ffab75'
      for (const width of [6, 3]) {
        ctx.lineWidth = width
        ctx.strokeStyle = width === 6 ? '#0d1c21' : color
        ctx.beginPath()
        ctx.moveTo(i ? px + 2 : cx, i ? cy : py + 2)
        ctx.lineTo(i ? px + ui.tileSize - 2 : cx, i ? cy : py + ui.tileSize - 2)
        ctx.stroke()
      }
      if (channel)
        drawArrow(
          cx + DX[channel.dir] * ui.tileSize * 0.32,
          cy + DY[channel.dir] * ui.tileSize * 0.32,
          channel.dir,
          ui.tileSize * 0.16,
          color,
          ctx,
        )
    }
    return
  }
  ctx.strokeStyle = tC >= 450 ? '#fb923c' : tC >= 120 ? '#fbbf24' : '#d97706'
  ctx.lineWidth = 1.7
  for (let k = -1; k <= 1; k++) {
    ctx.beginPath()
    ctx.moveTo(px + 7, cy + k * 6)
    ctx.lineTo(px + ui.tileSize - 7, cy + k * 6)
    ctx.stroke()
  }
  // Fixed 4-way thermal port copper nubs
  ctx.fillStyle = tC >= 300 ? '#fb923c' : '#ea580c'
  for (const d of DIRECTIONS) {
    const ex = cx + DX[d] * (ui.tileSize * 0.44)
    const ey = cy + DY[d] * (ui.tileSize * 0.44)
    ctx.beginPath()
    ctx.arc(ex, ey, 2.5, 0, Math.PI * 2)
    ctx.fill()
  }
}

export function drawGasSep(b: Building<'gas_sep'>, { ctx, px, py, cx, cy }: TileFrame) {
  ctx.drawImage(getBuildingSprite('gas_sep'), px, py, ui.tileSize, ui.tileSize)
  const gsOutMask = getGasSepOutMask(b)
  let firstFltGas = null
  for (const d of DIRECTIONS) {
    if (isPortClosed(b, d) || (gsOutMask & (1 << d)) === 0) continue
    const flt = getPortFilterList(b, d).filter((k) => FLUIDS[k]?.kind === 'gas')
    if (flt.length > 0 && !firstFltGas) firstFltGas = flt[0]
    drawArrow(
      cx + DX[d] * ui.tileSize * 0.34,
      cy + DY[d] * ui.tileSize * 0.34,
      d,
      ui.tileSize * (flt.length > 0 ? 0.14 : 0.12),
      flt.length > 0 ? '#c084fc' : '#94a3b8',
      ctx,
    )
  }
  ctx.fillStyle = '#e9d5ff'
  ctx.font = '800 9px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const gLbl = (firstFltGas && FLUIDS[firstFltGas]?.formula) || '气分'
  ctx.fillText(gLbl.replace('(g)', ''), cx, cy)
}

export function drawElectrolyzer(b: Building<'electrolyzer'>, { ctx, px, py, cx, cy, isPreview }: TileFrame) {
  ctx.drawImage(getBuildingSprite('electrolyzer'), px, py, ui.tileSize, ui.tileSize)
  if (b.working && !isPreview) {
    ctx.save()
    ctx.fillStyle = '#a78bfa'
    const by = py + ui.tileSize * 0.65 - ((game.runtime.beltAnimTime * 18) % (ui.tileSize * 0.35))
    ctx.beginPath()
    ctx.arc(px + ui.tileSize * 0.36, by, 1.8, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#38bdf8'
    ctx.beginPath()
    ctx.arc(px + ui.tileSize * 0.64, by, 1.8, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  const hDir = typeof b.h2OutDir === 'number' ? b.h2OutDir : b.dir
  const oDir = typeof b.o2OutDir === 'number' ? b.o2OutDir : rotate(b.dir, 1)
  if (isDirection(hDir) && !isPortClosed(b, hDir))
    drawArrow(
      cx + DX[hDir] * ui.tileSize * 0.34,
      cy + DY[hDir] * ui.tileSize * 0.34,
      hDir,
      ui.tileSize * 0.14,
      '#f472b6',
      ctx,
    )
  if (isDirection(oDir) && !isPortClosed(b, oDir))
    drawArrow(
      cx + DX[oDir] * ui.tileSize * 0.34,
      cy + DY[oDir] * ui.tileSize * 0.34,
      oDir,
      ui.tileSize * 0.13,
      '#22d3ee',
      ctx,
    )
  ctx.fillStyle = b.working ? '#fde047' : '#bae6fd'
  ctx.font = '800 9px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('H₂Oϟ', cx, cy)
}

export function drawMiner(b: Building<'miner'>, { ctx, px, py, cx, cy }: TileFrame) {
  ctx.drawImage(getBuildingSprite('miner'), px, py, ui.tileSize, ui.tileSize)
  // Drill circle
  ctx.fillStyle = '#0f172a'
  ctx.beginPath()
  ctx.arc(cx, cy, ui.tileSize * 0.22, 0, Math.PI * 2)
  ctx.fill()
  // The rotor follows actual production progress, including low-power slowdowns.
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((b.timer / MINER_TIME) * Math.PI * 2)
  ctx.strokeStyle = b.powered ? '#90eff2' : '#788595'
  ctx.lineWidth = 2.2
  for (let i = 0; i < 4; i++) {
    ctx.beginPath()
    ctx.moveTo(2, -7)
    ctx.lineTo(6, -3)
    ctx.lineTo(3.5, 0.5)
    ctx.stroke()
    ctx.rotate(Math.PI / 2)
  }
  ctx.fillStyle = b.outputItem ? '#ffaf59' : '#dce6ed'
  ctx.fillRect(-1.5, -1.5, 3, 3)
  ctx.restore()
  // Output port indicator
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.35,
    cy + DY[b.dir] * ui.tileSize * 0.35,
    b.dir,
    ui.tileSize * 0.14,
    '#fbbf24',
    ctx,
  )
}

export function drawCaster(b: Building<'caster'>, { ctx, px, py, cx, cy, isPreview }: TileFrame) {
  ctx.drawImage(getBuildingSprite('caster'), px, py, ui.tileSize, ui.tileSize)
  if (b.crafting && !isPreview) {
    ctx.save()
    ctx.fillStyle = `rgba(251, 146, 60, ${(0.22 + 0.16 * Math.sin(game.runtime.beltAnimTime * 7)).toFixed(2)})`
    ctx.fillRect(px + ui.tileSize * 0.22, py + ui.tileSize * 0.22, ui.tileSize * 0.56, ui.tileSize * 0.56)
    ctx.restore()
  }
  drawItem(cx, cy, 'gear', 0.78, b.crafting ? 600 : AMBIENT_TEMP, b.activeMat || b.outputMat || null, ctx)
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.33,
    cy + DY[b.dir] * ui.tileSize * 0.33,
    b.dir,
    ui.tileSize * 0.14,
    '#fbbf24',
    ctx,
  )
  if (b.crafting) {
    ctx.fillStyle = '#fb923c'
    ctx.fillRect(px + 5, py + ui.tileSize - 6, (ui.tileSize - 10) * Math.min(1, b.progress), 3)
  }
}

export function drawAssembler(b: Building<'assembler'>, { ctx, px, py, cx, cy }: TileFrame) {
  ctx.drawImage(getBuildingSprite('assembler'), px, py, ui.tileSize, ui.tileSize)
  // Opposed jaws close on the workpiece twice per assembly cycle.
  const gap = b.crafting ? 8 + 2 * Math.cos(b.progress * 4 * Math.PI) : 11
  for (const sign of [-1, 1]) {
    ctx.fillStyle = '#799ca5'
    ctx.fillRect(cx + sign * gap - 1.5, cy - 6, 3, 12)
    ctx.fillStyle = '#c4f9d9'
    ctx.fillRect(cx + sign * gap - 1.5, cy - 5, 3, 3)
  }
  // Target recipe icon right on roof
  drawItem(cx, cy, b.recipe, 0.78, AMBIENT_TEMP, null, ctx)
  // Output arrow
  drawArrow(
    cx + DX[b.dir] * ui.tileSize * 0.33,
    cy + DY[b.dir] * ui.tileSize * 0.33,
    b.dir,
    ui.tileSize * 0.14,
    '#fbbf24',
    ctx,
  )
  if (b.crafting) {
    ctx.fillStyle = '#34d399'
    ctx.fillRect(px + 5, py + ui.tileSize - 6, (ui.tileSize - 10) * Math.min(1, b.progress), 3)
  }
}
