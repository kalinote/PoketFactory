import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { TANK_CAP_L, TANK_SOLID_CAP } from '@/data/balance'
import { drawGenericBuildingObserve } from '@/ui/inspector/observeMachine'
import {
  ensureFluidsMap,
  getGasTotal,
  getLiquidTotal,
  getTankVerticalLayers,
} from '@/simulation/fluid/properties'
import { game } from '@/app/session'
import { getTankHost, getTankStats, isTank } from '@/buildings/tanks'
import { hasObserveView } from '@/ui/inspector/tabState'
import { ui } from '@/ui/state'

function getLayerDisplayColor(lyr) {
  if (lyr.isSolid) return lyr.color || '#94a3b8'
  if (lyr.isMix) {
    const keys = Object.keys(lyr.map || {})
    const first = keys[0]
    return (first && FLUIDS[first] && FLUIDS[first].color) || '#a78bfa'
  }
  return (FLUIDS[lyr.id] && FLUIDS[lyr.id].color) || '#38bdf8'
}

export function renderTankObserveView(dt = 0) {
  const obsPane = document.getElementById('tankObservePane')
  if (!obsPane || !obsPane.classList.contains('show')) return
  if (!ui.selectedCell) return
  let b = game.world.grid[ui.selectedCell.y]?.[ui.selectedCell.x]
  if (!b || !hasObserveView(b.type)) return

  ui.tankObserveAnimTime += dt
  const canvas = document.getElementById('tankObserveCanvas')
  const footer = document.getElementById('tankObserveFooter')
  if (!canvas) return

  const rect = canvas.getBoundingClientRect()
  const W = Math.max(300, Math.round(rect.width || 380))
  const H = Math.max(210, Math.round(rect.height || 236))
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
  }
  const ctx = canvas.getContext('2d')
  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, W, H)

  let obsTank = b
  let obsX = ui.selectedCell.x,
    obsY = ui.selectedCell.y
  if (b.type === 'tank_ext') {
    const th = getTankHost(game, obsX, obsY)
    if (th) {
      obsTank = th.b
      obsX = th.x
      obsY = th.y
    }
  }
  if (!isTank(obsTank.type)) {
    drawGenericBuildingObserve(
      ctx,
      W,
      H,
      footer,
      b,
      ui.selectedCell.x,
      ui.selectedCell.y,
      ui.tankObserveAnimTime,
    )
    ctx.restore()
    return
  }
  b = obsTank
  const obsSt = getTankStats(game, obsX, obsY)
  const obsCapL = obsSt.capL
  const obsSolidCap = obsSt.solidCap

  const isHP = b.type === 'hp_tank'
  const fMap = ensureFluidsMap(b)
  const liqL = getLiquidTotal(fMap)
  const gasSL = getGasTotal(fMap)
  const inSolids = b.solids || []
  const outSolids = b.outputQueue || []
  const solids = [...inSolids, ...outSolids]
  const sCnt = solids.length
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

  // 2. Build visual bands from density-sorted layers + settled solids at bottom
  const rawLayers = getTankVerticalLayers(b) // index 0 = top (lowest rho), last = bottom (highest rho)
  const liqLike = rawLayers.filter((l) => l.pipeKind === 'liquid' || l.label.startsWith('液'))
  const gasLike = rawLayers.filter(
    (l) => !(l.pipeKind === 'liquid' || l.label.startsWith('液')) && l.total >= 0.5,
  )

  const solidH = sCnt > 0 ? Math.min(tankH * 0.16, 12 + sCnt * 1.3) : 0
  const availH = tankH - solidH

  // Compute liquid column height strictly proportional to TANK_CAP_L (with tiny readable floor if present)
  const totalLiqLikeVol = liqLike.reduce(
    (s, l) => s + (l.pipeKind === 'liquid' ? l.total : l.total * 0.0015),
    0,
  )
  const liqColH =
    liqLike.length > 0 ? Math.min(availH, Math.max(16, (totalLiqLikeVol / obsCapL) * availH)) : 0
  const liqTopY = botY - solidH - liqColH
  const headH = Math.max(0, liqTopY - topY)

  // Compute visual bands (stored top -> bottom for clean non-crossing leader lines!)
  const bands = []

  // 2a. Gas headspace bands (top -> bottom, filling headspace proportional to SL share)
  if (gasLike.length > 0 && headH > 4) {
    const gasSum = gasLike.reduce((s, l) => s + l.total, 0)
    let curY = topY
    for (let i = 0; i < gasLike.length; i++) {
      const g = gasLike[i]
      const share = gasSum > 0 ? g.total / gasSum : 1 / gasLike.length
      const bh = i === gasLike.length - 1 ? Math.max(6, liqTopY - curY) : Math.max(8, headH * share)
      const y1 = Math.min(liqTopY, curY + bh)
      bands.push({
        y0: curY,
        y1,
        midY: (curY + y1) / 2,
        isGas: true,
        isMix: g.isMix,
        color: getLayerDisplayColor(g),
        name: g.isMix ? `${g.label} (气)` : `${FLUIDS[g.id]?.name || g.label} (${g.label})`,
        shortName: g.label,
        amountText: `${g.total.toFixed(0)} SL (${(share * 100).toFixed(1)}%)`,
        pressText: `气压：${topP.toFixed(2)} bar · ρ=${(g.density * 1000).toFixed(2)}g/L`,
        density: g.density,
      })
      curY = y1
    }
  }

  // 2b. Liquid & liquefied bands (top -> bottom, cumulative hydrostatic bottom pressure!)
  let cumP = topP
  if (liqLike.length > 0 && liqColH > 2) {
    let curY = liqTopY
    for (let i = 0; i < liqLike.length; i++) {
      const l = liqLike[i]
      const effL = l.pipeKind === 'liquid' ? l.total : l.total * 0.0015
      const shareOfCol = totalLiqLikeVol > 0 ? effL / totalLiqLikeVol : 1 / liqLike.length
      const bh =
        i === liqLike.length - 1 ? Math.max(6, botY - solidH - curY) : Math.max(10, liqColH * shareOfCol)
      const y1 = Math.min(botY - solidH, curY + bh)
      const layerHead = (effL / obsCapL) * 2.2 * Math.max(0.5, l.density)
      cumP = Math.min(obsSt.maxBar, cumP + layerHead)
      const pctOfTank = (effL / obsCapL) * 100
      bands.push({
        y0: curY,
        y1,
        midY: (curY + y1) / 2,
        isGas: false,
        isLiquid: true,
        color: getLayerDisplayColor(l),
        name:
          l.pipeKind === 'liquid'
            ? `${FLUIDS[l.id]?.name || l.label} (${FLUIDS[l.id]?.formula || ''})`
            : l.label,
        shortName: l.label,
        amountText:
          l.pipeKind === 'liquid'
            ? `${l.total.toFixed(0)} L (${pctOfTank.toFixed(1)}%)`
            : `${l.total.toFixed(0)} SL (液化)`,
        pressText: `压力(底部)：${cumP.toFixed(2)} bar`,
        density: l.density,
      })
      curY = y1
    }
  }

  // 2c. Settled solids layer at bottom
  if (sCnt > 0 && solidH > 0) {
    const sCounts = {}
    for (const s of solids) sCounts[s.type] = (sCounts[s.type] || 0) + 1
    const topSolidKey = Object.entries(sCounts).sort((a, c) => c[1] - a[1])[0][0]
    const sLabel = Object.entries(sCounts)
      .map(([k, c]) => `${ITEMS[k]?.name || k}×${c}`)
      .join(' ')
    bands.push({
      y0: botY - solidH,
      y1: botY,
      midY: botY - solidH / 2,
      isSolid: true,
      color: (ITEMS[topSolidKey] && ITEMS[topSolidKey].color) || '#94a3b8',
      name: `固体沉积`,
      shortName: '固体',
      amountText:
        outSolids.length > 0
          ? `${sLabel} (含${outSolids.length}产物)`
          : `${sLabel} (${sCnt}/${TANK_SOLID_CAP})`,
      pressText: `压力(底部)：${botP.toFixed(2)} bar`,
      density: 5.0,
    })
  }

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
  for (let val = 400; val < TANK_CAP_L; val += 400) {
    const gy = botY - (val / TANK_CAP_L) * tankH
    ctx.beginPath()
    ctx.moveTo(tankX, gy)
    ctx.lineTo(tankX + tankW, gy)
    ctx.stroke()
  }

  const tAnim = ui.tankObserveAnimTime

  for (let i = 0; i < bands.length; i++) {
    const bd = bands[i]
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
      if (b.boilingNow || b.gasifyingNow || b.activeRuleId) {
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
        const sDef = ITEMS[solids[si].type]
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

  // 5. Right-side elbow leader lines & layer info cards (up to 4 cleanly spaced rows)
  const shownBands = bands.slice(0, 4)
  const rowCount = shownBands.length
  const rowSlotH = rowCount > 0 ? Math.min(54, (tankH + 6) / rowCount) : 50
  const startCallY = topY + Math.max(0, (tankH - rowSlotH * rowCount) / 2)

  for (let i = 0; i < rowCount; i++) {
    const bd = shownBands[i]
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
    ctx.roundRect ? ctx.roundRect(swX, swY, 13, 13, 3.5) : ctx.rect(swX, swY, 13, 13)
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

  ctx.restore()

  // 6. Bottom summary footer bar (exact match to reference layout!)
  if (footer) {
    const liqPct = ((liqL / obsCapL) * 100).toFixed(1)
    const extra = []
    if (gasSL > 0.1) extra.push(`气 ${gasSL.toFixed(0)}SL`)
    if (sCnt > 0)
      extra.push(
        outSolids.length > 0
          ? `固 ${inSolids.length}/${obsSolidCap} +产物${outSolids.length}`
          : `固 ${sCnt}/${obsSolidCap}`,
      )
    const extraStr = extra.length ? ` · ${extra.join(' · ')}` : ''
    footer.innerHTML = `
            <div><strong>总量：</strong>${Math.round(liqL).toLocaleString('en-US')} L / ${obsCapL.toLocaleString('en-US')} L (${liqPct}%)${extraStr}</div>
            <div class="tank-obs-pills">
              <span style="color:#93a4c3;">压力(表压)</span>
              <span class="tank-obs-pill top-p">顶部：${topP.toFixed(2)} bar</span>
              <span class="tank-obs-pill bot-p">底部：${botP.toFixed(2)} bar</span>
            </div>
          `
  }
}
