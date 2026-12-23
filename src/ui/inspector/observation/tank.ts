import { game } from '@/app/session'
import { getTankStats } from '@/buildings/tanks'
import { requiredAt } from '@/core/collections'
import { ITEMS } from '@/data/items'
import { retainedVolume, salts } from '@/simulation/fluid/solids'
import { getGasTotal, getLiquidTotal } from '@/simulation/fluid/properties'
import { ui } from '@/ui/state'

import type { Tank } from '@/core/types/building'
import { getTankBands } from './tankLayers'
export function drawTankView(
  ctx: CanvasRenderingContext2D,
  b: Tank,
  obsX: number,
  obsY: number,
  W: number,
  H: number,
  footer: HTMLElement,
) {
  const obsSt = getTankStats(game, obsX, obsY)
  const obsCapL = obsSt.capL
  const obsSolidCap = obsSt.solidCap

  const fMap = b.fluids
  const liqL = getLiquidTotal(fMap)
  const gasSL = getGasTotal(fMap)
  const inSolids = b.solids || []
  const outSolids = b.outputQueue || []
  const sCnt = inSolids.length + outSolids.length
  const topP = b.gasPress || 0
  const botP = b.pressure || 0

  // Geometry matching the reference layout: left scale + center tank + right callouts
  const topY = 24
  const botY = H - 14
  const tankH = botY - topY
  const axisX = 44
  const tankX = 54
  const tankW = Math.min(126, Math.max(90, Math.round(W * 0.29)))
  const rightStartX = tankX + tankW + 30

  // 1. Left graduated ruler ("液位 / L")
  ctx.fillStyle = '#cbd5e1'
  ctx.font = '700 10.5px sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText('液位 / L', 6, 11)

  ctx.strokeStyle = '#475569'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.moveTo(axisX, topY)
  ctx.lineTo(axisX, botY)
  ctx.stroke()

  ctx.font = '600 9.5px sans-serif'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  for (let i = 0; i <= 10; i++) {
    const val = Math.round((obsCapL * i) / 10)
    const frac = i / 10
    const yPos = botY - frac * tankH
    const isMajor = i % 2 === 0
    ctx.strokeStyle = isMajor ? '#94a3b8' : '#475569'
    ctx.lineWidth = isMajor ? 1.5 : 1
    ctx.beginPath()
    ctx.moveTo(axisX - (isMajor ? 4.5 : 2.5), yPos)
    ctx.lineTo(axisX + (isMajor ? 3 : 1.5), yPos)
    ctx.stroke()
    if (isMajor) {
      ctx.fillStyle = '#94a3b8'
      ctx.fillText(val.toLocaleString('en-US'), axisX - 7, yPos)
    }
  }

  const { bands, solids } = getTankBands(b, obsSt, topY, botY)
  const view = { ctx, W, topY, botY, tankH, tankX, tankW, rightStartX }
  drawContents(b, obsCapL, bands, solids, view)
  drawLabels(bands, view)
  if (footer) {
    const frozen = retainedVolume(b.frozen)
    const liqPct = (((liqL + frozen) / obsCapL) * 100).toFixed(1)
    const extra = []
    if (frozen) {
      const crystals = Object.keys(b.frozen ?? {}).some((key) => salts.has(key))
      const volume = +frozen.toFixed(3)
      extra.push(crystals ? `沉积占位 ${volume}L` : `凝固 ${volume}L 等效液量`)
    }
    if (gasSL > 0.1) extra.push(`气 ${gasSL.toFixed(0)}SL`)
    if (sCnt > 0)
      extra.push(
        outSolids.length > 0
          ? `固 ${inSolids.length}/${obsSolidCap} +产物${outSolids.length}`
          : `固 ${sCnt}/${obsSolidCap}`,
      )
    const extraStr = extra.length ? ` · ${extra.join(' · ')}` : ''
    footer.innerHTML = `
            <div><strong>总量：</strong>${(liqL + frozen).toLocaleString('en-US')} L / ${obsCapL.toLocaleString('en-US')} L (${liqPct}%)${extraStr}</div>
            <div class="tank-obs-pills">
              <span style="color:#93a4c3;">压力(表压)</span>
              <span class="tank-obs-pill top-p">顶部：${topP.toFixed(2)} bar</span>
              <span class="tank-obs-pill bot-p">底部：${botP.toFixed(2)} bar</span>
            </div>
          `
  }
}

type TankBands = ReturnType<typeof getTankBands>
interface TankView {
  ctx: CanvasRenderingContext2D
  W: number
  topY: number
  botY: number
  tankH: number
  tankX: number
  tankW: number
  rightStartX: number
}
function drawContents(
  b: Tank,
  obsCapL: number,
  bands: TankBands['bands'],
  solids: TankBands['solids'],
  { ctx, tankH, topY, botY, tankX, tankW }: TankView,
) {
  const isHP = b.type === 'hp_tank'
  // 3. Draw Tank Vessel Interior + Animated Fluid/Gas/Solid Cutaway
  ctx.save()
  ctx.beginPath()
  ctx.rect(tankX, topY, tankW, tankH)
  ctx.clip()

  // Dark background + subtle 400L horizontal guide lines
  ctx.fillStyle = '#070d19'
  ctx.fillRect(tankX, topY, tankW, tankH)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)'
  ctx.lineWidth = 1
  for (let val = 400; val < obsCapL; val += 400) {
    const gy = botY - (val / obsCapL) * tankH
    ctx.beginPath()
    ctx.moveTo(tankX, gy)
    ctx.lineTo(tankX + tankW, gy)
    ctx.stroke()
  }

  const tAnim = ui.observationTime

  for (let i = 0; i < bands.length; i++) {
    const bd = requiredAt(bands, i)
    if (bd.isGas) {
      // Translucent stratified gas haze
      const grad = ctx.createLinearGradient(0, bd.y0, 0, bd.y1)
      grad.addColorStop(0, bd.color + '55')
      grad.addColorStop(1, bd.color + '30')
      ctx.fillStyle = grad
      ctx.fillRect(tankX, bd.y0, tankW, bd.y1 - bd.y0)

      // Drifting gas particles (rising faster if venting!)
      const pCount = Math.min(10, Math.max(3, Math.floor((bd.y1 - bd.y0) / 14)))
      ctx.fillStyle = bd.color
      for (let p = 0; p < pCount; p++) {
        const seed = (i + 1) * 31.7 + p * 17.3
        const px = tankX + 8 + (Math.sin(seed + tAnim * 0.9) * 0.5 + 0.5) * (tankW - 16)
        const speed = b.ventingNow ? 26 : 6
        const span = Math.max(6, bd.y1 - bd.y0 - 4)
        const py = bd.y1 - 2 - ((seed * 13 + tAnim * speed) % span)
        ctx.globalAlpha = 0.55
        ctx.beginPath()
        ctx.arc(px, py, 1.5, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1

      // Subtle dashed boundary between gas strata
      if (i > 0) {
        ctx.save()
        ctx.setLineDash(bd.isMix ? [3, 3] : [5, 2])
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.32)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(tankX, bd.y0)
        ctx.lineTo(tankX + tankW, bd.y0)
        ctx.stroke()
        ctx.restore()
      }
    } else if (bd.isLiquid) {
      // Animated wavy liquid surface
      ctx.beginPath()
      ctx.moveTo(tankX, bd.y1)
      ctx.lineTo(tankX, bd.y0)
      const waveAmp = b.boilingNow ? 2.6 : 1.3
      for (let wx = 0; wx <= tankW; wx += 6) {
        const wy = bd.y0 + Math.sin(tAnim * (b.boilingNow ? 5.2 : 2.3) + wx * 0.09 + i * 1.7) * waveAmp
        ctx.lineTo(tankX + wx, wy)
      }
      ctx.lineTo(tankX + tankW, bd.y1)
      ctx.closePath()

      const lGrad = ctx.createLinearGradient(0, bd.y0, 0, bd.y1)
      lGrad.addColorStop(0, bd.color + 'ee')
      lGrad.addColorStop(1, bd.color + 'aa')
      ctx.fillStyle = lGrad
      ctx.fill()

      // Crisp bright interface highlight (inspired by reference image)
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.72)'
      ctx.lineWidth = 1.3
      ctx.beginPath()
      for (let wx = 0; wx <= tankW; wx += 6) {
        const wy = bd.y0 + Math.sin(tAnim * (b.boilingNow ? 5.2 : 2.3) + wx * 0.09 + i * 1.7) * waveAmp
        if (wx === 0) ctx.moveTo(tankX + wx, wy)
        else ctx.lineTo(tankX + wx, wy)
      }
      ctx.stroke()

      // Boiling / reaction rising bubbles
      if (b.boilingNow || b.activeRuleId) {
        const bCnt = b.boilingNow ? 7 : 4
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)'
        ctx.lineWidth = 1
        const span = Math.max(8, bd.y1 - bd.y0 - 4)
        for (let k = 0; k < bCnt; k++) {
          const bx = tankX + 10 + ((k * 29 + i * 13) % Math.max(12, tankW - 20))
          const by = bd.y1 - 2 - ((tAnim * 38 + k * 19) % span)
          ctx.beginPath()
          ctx.arc(bx, by, 1.8 + (k % 2) * 0.8, 0, Math.PI * 2)
          ctx.stroke()
        }
      }
    } else if (bd.isFrozen) {
      ctx.fillStyle = '#386678'
      ctx.fillRect(tankX, bd.y0, tankW, bd.y1 - bd.y0)
      ctx.strokeStyle = bd.color
      ctx.beginPath()
      for (let i = tankX; i < tankX + tankW; i += 9) {
        ctx.moveTo(i, bd.y0)
        ctx.lineTo(i + 7, bd.y1)
      }
      ctx.stroke()
    } else if (bd.isSolid) {
      // Settled granular solid bed at tank floor
      ctx.fillStyle = 'rgba(30, 41, 59, 0.85)'
      ctx.fillRect(tankX, bd.y0, tankW, bd.y1 - bd.y0)
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(tankX, bd.y0)
      ctx.lineTo(tankX + tankW, bd.y0)
      ctx.stroke()
      const cols = 6
      const cellW = (tankW - 12) / cols
      for (let si = 0; si < solids.length; si++) {
        const sDef = ITEMS[requiredAt(solids, si).type]
        ctx.fillStyle = (sDef && sDef.color) || '#cbd5e1'
        const col = si % cols
        const row = Math.floor(si / cols)
        const sx = tankX + 6 + col * cellW + cellW * 0.5
        const sy = botY - 5 - row * 6
        ctx.beginPath()
        ctx.arc(sx, Math.max(bd.y0 + 3, sy), 3.1, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }

  if (bands.length === 0) {
    ctx.fillStyle = '#475569'
    ctx.font = '600 11px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('储罐空置', tankX + tankW / 2, topY + tankH / 2)
  }
  ctx.restore()

  // 4. Vessel outer frame (open top rim + rising wisps when ventOpen is ON!)
  ctx.strokeStyle = isHP ? '#f59e0b' : '#38bdf8'
  ctx.lineWidth = 2
  if (b.ventOpen) {
    // Draw U-shape + partial open top lid
    const gapW = tankW * 0.44
    const gapX0 = tankX + (tankW - gapW) / 2
    const gapX1 = gapX0 + gapW
    ctx.beginPath()
    ctx.moveTo(gapX0, topY)
    ctx.lineTo(tankX, topY)
    ctx.lineTo(tankX, botY)
    ctx.lineTo(tankX + tankW, botY)
    ctx.lineTo(tankX + tankW, topY)
    ctx.lineTo(gapX1, topY)
    ctx.stroke()

    // Open lid glowing vent wisps
    ctx.strokeStyle = b.ventingNow ? '#38bdf8' : 'rgba(125, 211, 252, 0.55)'
    ctx.lineWidth = 1.4
    for (let w = 0; w < 3; w++) {
      const wx = gapX0 + gapW * (0.25 + w * 0.25)
      const lift = (tAnim * (b.ventingNow ? 22 : 8) + w * 7) % 14
      ctx.globalAlpha = Math.max(0.15, 1 - lift / 14)
      ctx.beginPath()
      ctx.moveTo(wx, topY - lift)
      ctx.lineTo(wx + Math.sin(tAnim * 4 + w) * 2.5, topY - lift - 5)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  } else {
    ctx.strokeRect(tankX, topY, tankW, tankH)
  }
}
function drawLabels(
  bands: TankBands['bands'],
  { W, ctx, tankH, topY, botY, tankX, tankW, rightStartX }: TankView,
) {
  // 5. Right-side elbow leader lines & layer info cards (up to 4 cleanly spaced rows)
  const shownBands = bands.slice(0, 4)
  const rowCount = shownBands.length
  const rowSlotH = rowCount > 0 ? Math.min(54, (tankH + 6) / rowCount) : 50
  const startCallY = topY + Math.max(0, (tankH - rowSlotH * rowCount) / 2)

  for (let i = 0; i < rowCount; i++) {
    const bd = requiredAt(shownBands, i)
    const cardY = startCallY + i * rowSlotH
    const swatchY = cardY + 12
    const dotX = tankX + tankW - 11
    const dotY = Math.max(topY + 5, Math.min(botY - 5, bd.midY))
    const elbowX = tankX + tankW + 10
    const lineEndX = rightStartX - 5

    // Leader elbow line with dark outline halo
    ctx.strokeStyle = '#090f1c'
    ctx.lineWidth = 3.2
    ctx.beginPath()
    ctx.moveTo(dotX, dotY)
    ctx.lineTo(elbowX, dotY)
    ctx.lineTo(lineEndX - 8, swatchY)
    ctx.lineTo(lineEndX, swatchY)
    ctx.stroke()

    ctx.strokeStyle = '#94a3b8'
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(dotX, dotY)
    ctx.lineTo(elbowX, dotY)
    ctx.lineTo(lineEndX - 8, swatchY)
    ctx.lineTo(lineEndX, swatchY)
    ctx.stroke()

    // Anchor dot inside tank layer (white ring + dark core, matching reference!)
    ctx.fillStyle = '#0f172a'
    ctx.beginPath()
    ctx.arc(dotX, dotY, 3.6, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#f8fafc'
    ctx.lineWidth = 1.5
    ctx.stroke()

    // Color swatch box
    const swX = rightStartX
    const swY = swatchY - 7
    ctx.fillStyle = bd.color
    ctx.beginPath()
    if (ctx.roundRect) ctx.roundRect(swX, swY, 13, 13, 3.5)
    else ctx.rect(swX, swY, 13, 13)
    ctx.fill()
    ctx.strokeStyle = '#e2e8f0'
    ctx.lineWidth = 1.1
    ctx.stroke()

    // Layer title + amount + bottom pressure
    const tx = swX + 18
    const maxTextW = Math.max(80, W - tx - 4)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#f1f5f9'
    ctx.font = '700 11px sans-serif'
    ctx.fillText(bd.name, tx, swatchY, maxTextW)

    ctx.fillStyle = '#cbd5e1'
    ctx.font = '600 10px sans-serif'
    ctx.fillText(bd.amountText, tx, swatchY + 13, maxTextW)

    ctx.fillStyle = '#93a4c3'
    ctx.font = '500 9.5px sans-serif'
    ctx.fillText(bd.pressText, tx, swatchY + 25, maxTextW)

    // Divider between callouts
    if (i < rowCount - 1) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(swX, cardY + rowSlotH - 3)
      ctx.lineTo(W - 6, cardY + rowSlotH - 3)
      ctx.stroke()
    }
  }

  if (bands.length > 4) {
    ctx.fillStyle = '#93a4c3'
    ctx.font = '600 9.5px sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText(`+${bands.length - 4} 层`, W - 6, botY - 2)
  }
}
