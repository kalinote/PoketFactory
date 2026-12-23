import { liquidInventory } from '@/simulation/chemistry/inventory'
import { thermalStatus } from '@/simulation/thermal/process'
import { game } from '@/app/session'
import { getChamberHost, getChamberStats } from '@/buildings/chambers'
import { requiredAt } from '@/core/collections'
import type { Amounts } from '@/core/types/material'
import { AMBIENT_TEMP } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { SUBSTANCES } from '@/data/species'
import { ITEMS } from '@/data/items'
import { CHEMICAL_REACTIONS } from '@/data/reactions'

import type { ChamberTile } from '@/core/types/building'
import { drawObserveCallout, type ObservationFrame } from './callout'

const metallic = (key: string) => SUBSTANCES[FLUIDS[key]!.substance]?.metal

export function drawChamberView(b: ChamberTile, { ctx, W, H, gx, gy, t, setFooter }: ObservationFrame) {
  const hostObj = b.type === 'chamber_ext' ? getChamberHost(game, gx, gy) : { x: gx, y: gy, b }
  const h = hostObj ? hostObj.b : null
  if (!h || !hostObj) {
    ctx.fillStyle = '#94a3b8'
    ctx.font = '600 12px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('扩展腔体未连接主反应腔/火炉', W / 2, H / 2)
    setFooter('<strong>状态：</strong>独立空置', '0°C', '0.0 bar')
    return
  }
  const cSt = getChamberStats(game, hostObj.x, hostObj.y)
  const tempC = h.chamberTemp ?? AMBIENT_TEMP
  const pressB = h.chamberPress || 0
  const topY = 22,
    botY = H - 14,
    chH = botY - topY
  const thermX = 36,
    chX = 52,
    chW = Math.min(126, Math.max(92, Math.round(W * 0.29)))
  const rightX = chX + chW + 28

  // Left Thermometer scale (auto-scales to 2000°C for high-temp smelting)
  const tScaleMax = tempC > 1200 ? 2000 : 1200
  const tTicks = tScaleMax > 1200 ? [0, 500, 1000, 1500, 2000] : [0, 400, 800, 1200]
  ctx.fillStyle = '#cbd5e1'
  ctx.font = '700 10px sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText('温度/°C', 4, 11)
  ctx.fillStyle = '#0f172a'
  ctx.fillRect(thermX - 3, topY, 6, chH)
  const tFrac = Math.max(0, Math.min(1, tempC / tScaleMax))
  const tFillH = chH * tFrac
  const tGrad = ctx.createLinearGradient(0, botY, 0, topY)
  tGrad.addColorStop(0, '#38bdf8')
  tGrad.addColorStop(0.45, '#f59e0b')
  tGrad.addColorStop(1, '#ef4444')
  ctx.fillStyle = tGrad
  ctx.fillRect(thermX - 2.5, botY - tFillH, 5, tFillH)
  ctx.strokeStyle = '#64748b'
  ctx.lineWidth = 1.2
  ctx.strokeRect(thermX - 3, topY, 6, chH)
  ctx.font = '600 9px sans-serif'
  ctx.textAlign = 'right'
  ctx.fillStyle = '#94a3b8'
  for (const tv of tTicks) {
    const ty = botY - (tv / tScaleMax) * chH
    ctx.fillText(String(tv), thermX - 6, ty)
  }

  // Center reaction chamber vessel
  const gMap: Amounts = {}
  for (const [k, v] of Object.entries(h.gasesIn || {})) if (v > 0.5) gMap[k] = (gMap[k] || 0) + v
  for (const [k, v] of Object.entries(h.gasOutBuf || {})) if (v > 0.5) gMap[k] = (gMap[k] || 0) + v
  const gEntries = Object.entries(gMap).sort((a, c) => c[1] - a[1])
  const gTot = gEntries.reduce((s, [, v]) => s + v, 0)
  const feeds = Object.entries(liquidInventory(h)).filter(([, v]) => v > 0.001)
  const liqEntries = Object.entries(h.liqOutBuf || {})
    .filter(([, v]) => v > 0.01)
    .sort((a, c) => c[1] - a[1])
  const liqOutTot = liqEntries.reduce((s, [, v]) => s + v, 0)
  const allSol = [...(h.solids || []), ...(h.outputQueue || [])]
  const isHeating = h.type === 'furnace' ? (h.burnTimer || 0) > 0 : h.targetTempC > 0 && h.powered

  ctx.save()
  ctx.beginPath()
  ctx.rect(chX, topY, chW, chH)
  ctx.clip()
  ctx.fillStyle = '#090e1a'
  ctx.fillRect(chX, topY, chW, chH)
  // Thermal glow from bottom heater / hearth
  if (tempC > 100) {
    const glowA = Math.min(0.42, (tempC - 100) / 1400)
    const gGlow = ctx.createLinearGradient(0, botY, 0, topY)
    gGlow.addColorStop(0, `rgba(249,115,22,${glowA})`)
    gGlow.addColorStop(1, 'rgba(249,115,22,0)')
    ctx.fillStyle = gGlow
    ctx.fillRect(chX, topY, chW, chH)
  }
  // Gas zone & liquid layers
  const heatH = 14
  const solH = allSol.length > 0 ? Math.min(34, 14 + allSol.length * 1.6) : 0
  const maxLiqRef = 20 + cSt.extCount * 10
  const liqH = liqOutTot > 0.01 ? Math.max(16, Math.min(chH * 0.38, (liqOutTot / maxLiqRef) * chH * 0.38)) : 0
  const liqY0 = botY - heatH - solH - liqH
  const maxW = cSt.liquidInCap
  const feedLiqL = feeds.reduce((a, [, n]) => a + n, 0)
  const watH = feedLiqL > 0.01 ? Math.max(14, Math.min(chH * 0.32, (feedLiqL / maxW) * chH * 0.32)) : 0
  const watY0 = liqY0 - watH
  if (gTot > 0.5) {
    const topGas = FLUIDS[requiredAt(gEntries, 0)[0]]!
    const gGrad = ctx.createLinearGradient(0, topY, 0, watY0)
    gGrad.addColorStop(0, topGas.color + '55')
    gGrad.addColorStop(1, topGas.color + '20')
    ctx.fillStyle = gGrad
    ctx.fillRect(chX, topY, chW, Math.max(10, watY0 - topY))
    ctx.fillStyle = topGas.color
    for (let p = 0; p < 8; p++) {
      const px = chX + 8 + (Math.sin(p * 19.3 + t * 1.4) * 0.5 + 0.5) * (chW - 16)
      const py = watY0 - 4 - ((t * 24 + p * 23) % Math.max(12, watY0 - topY - 6))
      ctx.globalAlpha = 0.6
      ctx.beginPath()
      ctx.arc(px, py, 1.6, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }
  // Molten / liquid output pool (liqOutBuf: molten metals, H2SO4, etc.)
  if (liqH > 0 && liqEntries.length > 0) {
    const topLiqKey = requiredAt(liqEntries, 0)[0]
    const topLiqDef = FLUIDS[topLiqKey] || { color: '#fb923c' }
    const isMolten = metallic(topLiqKey)
    ctx.beginPath()
    ctx.moveTo(chX, liqY0 + liqH)
    ctx.lineTo(chX, liqY0)
    for (let lx = 0; lx <= chW; lx += 6) {
      ctx.lineTo(chX + lx, liqY0 + Math.sin(t * (isMolten ? 2.2 : 3.0) + lx * 0.12) * 1.4)
    }
    ctx.lineTo(chX + chW, liqY0 + liqH)
    ctx.closePath()
    const lGrad = ctx.createLinearGradient(0, liqY0, 0, liqY0 + liqH)
    lGrad.addColorStop(0, topLiqDef.color + 'ee')
    lGrad.addColorStop(1, topLiqDef.color + 'aa')
    ctx.fillStyle = lGrad
    ctx.fill()
    if (isMolten) {
      ctx.strokeStyle = 'rgba(254,240,138,0.72)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      for (let lx = 0; lx <= chW; lx += 6) {
        const ly = liqY0 + Math.sin(t * 2.2 + lx * 0.12) * 1.4
        if (lx === 0) ctx.moveTo(chX + lx, ly)
        else ctx.lineTo(chX + lx, ly)
      }
      ctx.stroke()
    }
  }
  // Water / methanol feed layer with boiling bubbles
  if (watH > 0) {
    ctx.beginPath()
    ctx.moveTo(chX, watY0 + watH)
    ctx.lineTo(chX, watY0)
    for (let wx = 0; wx <= chW; wx += 6) {
      ctx.lineTo(
        chX + wx,
        watY0 + Math.sin(t * (h.boilingNow ? 6 : 2.5) + wx * 0.1) * (h.boilingNow ? 2.4 : 1.2),
      )
    }
    ctx.lineTo(chX + chW, watY0 + watH)
    ctx.closePath()
    ctx.fillStyle = 'rgba(56,189,248,0.82)'
    ctx.fill()
    if (h.boilingNow) {
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'
      ctx.lineWidth = 1
      for (let k = 0; k < 6; k++) {
        const bx = chX + 10 + ((k * 23) % (chW - 20))
        const by = watY0 + watH - 2 - ((t * 36 + k * 11) % Math.max(8, watH - 3))
        ctx.beginPath()
        ctx.arc(bx, by, 1.8, 0, Math.PI * 2)
        ctx.stroke()
      }
    }
  }
  // Solid bed
  if (solH > 0) {
    ctx.fillStyle = 'rgba(30,41,59,0.85)'
    ctx.fillRect(chX, botY - heatH - solH, chW, solH)
    const cols = 6,
      cw = (chW - 10) / cols
    for (let i = 0; i < Math.min(18, allSol.length); i++) {
      const sDef = ITEMS[requiredAt(allSol, i).type]
      ctx.fillStyle = (sDef && sDef.color) || '#cbd5e1'
      ctx.beginPath()
      ctx.arc(
        chX + 5 + ((i % cols) + 0.5) * cw,
        botY - heatH - 5 - Math.floor(i / cols) * 6,
        2.8,
        0,
        Math.PI * 2,
      )
      ctx.fill()
    }
  }
  // Bottom heater coils / hearth flames
  ctx.fillStyle = '#111827'
  ctx.fillRect(chX, botY - heatH, chW, heatH)
  if (isHeating) {
    for (let f = 0; f < 5; f++) {
      const fx = chX + 12 + f * ((chW - 24) / 4)
      const fh = 5 + Math.sin(t * 9 + f * 1.7) * 3
      ctx.fillStyle = h.type === 'furnace' ? '#fb923c' : '#f43f5e'
      ctx.beginPath()
      ctx.moveTo(fx - 4, botY - 2)
      ctx.lineTo(fx, botY - 2 - fh)
      ctx.lineTo(fx + 4, botY - 2)
      ctx.fill()
    }
  } else {
    ctx.strokeStyle = '#334155'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(chX + 8, botY - 7)
    ctx.lineTo(chX + chW - 8, botY - 7)
    ctx.stroke()
  }
  // Reaction progress overlay bar at top inside chamber
  if (h.activeRuleId) {
    ctx.fillStyle = 'rgba(251,146,60,0.9)'
    ctx.fillRect(chX, topY, chW * Math.min(1, h.progress || 0), 3.5)
  }
  ctx.restore()
  ctx.strokeStyle = h.type === 'furnace' ? '#f97316' : '#fb923c'
  ctx.lineWidth = 2
  ctx.strokeRect(chX, topY, chW, chH)

  // Right callouts
  const cards = []
  if (gEntries.length > 0) {
    const gStr = gEntries
      .slice(0, 3)
      .map(([k, v]) => `${FLUIDS[k]?.formula ?? k}:${v.toFixed(0)}`)
      .join(' ')
    cards.push({
      y: topY + Math.max(14, (watY0 - topY) * 0.45),
      color: FLUIDS[requiredAt(gEntries, 0)[0]]!.color,
      title: '腔内气体',
      l1: `${gTot.toFixed(0)} SL`,
      l2: gStr,
    })
  }
  for (const [key, n] of feeds) {
    cards.push({
      y: watY0 + watH / 2,
      color: FLUIDS[key]?.color ?? '#38bdf8',
      title: FLUIDS[key]?.name ?? key,
      l1: `${n.toFixed(2)} / ${maxW.toFixed(1)} L`,
      l2: key === h.boilingLiquid ? '连续沸腾产汽中' : '待反应进料',
    })
  }
  if (liqEntries.length > 0) {
    const pDef = FLUIDS[requiredAt(liqEntries, 0)[0]] || {
      name: requiredAt(liqEntries, 0)[0],
      color: '#fb923c',
    }
    const isMolten = metallic(requiredAt(liqEntries, 0)[0])
    const lStr = liqEntries
      .slice(0, 2)
      .map(([k, v]) => `${FLUIDS[k]?.name || k} ${v.toFixed(1)}L`)
      .join(' ')
    cards.push({
      y: liqY0 + liqH / 2,
      color: pDef.color,
      title: isMolten ? '熔融金属液' : '液态产物',
      l1: `${liqOutTot.toFixed(1)} L`,
      l2: lStr,
    })
  }
  if (allSol.length > 0) {
    const sm: Amounts = {}
    for (const s of allSol) sm[s.type] = (sm[s.type] || 0) + 1
    const sTxt = Object.entries(sm)
      .map(([k, c]) => `${ITEMS[k]?.name || k}×${c}`)
      .join(' ')
    cards.push({
      y: botY - heatH - solH / 2,
      color: ITEMS[requiredAt(allSol, 0).type]?.color || '#cbd5e1',
      title: `固体 (${(h.solids || []).length}/${cSt.solidCap})`,
      l1: sTxt,
      l2: (h.outputQueue || []).length ? `待出产物 ${(h.outputQueue || []).length} 块` : '参与反应/燃料',
    })
  }
  const active = h.activeRuleId ?? (h.gasifyingNow || h.combustingNow || h.boilingNow ? h.lastRuleId : null)
  const rxn = active ? CHEMICAL_REACTIONS[active] : undefined
  cards.push({
    y: botY - 8,
    color: isHeating ? '#fb923c' : '#64748b',
    title: rxn?.name ?? (h.boilingLiquid ? (FLUIDS[h.boilingLiquid]?.name ?? '液体') + '汽化' : '热源状态'),
    l1: rxn
      ? `${Math.round((h.progress || 0) * 100)}% ${thermalStatus(h) || '反应中'}`
      : isHeating
        ? '持续供热中'
        : '保温待机',
    l2: `腔体 ${cSt.extCount + 1} 格 · 速率×${cSt.speedMult.toFixed(2)}`,
  })

  const shown = cards.slice(0, 4)
  const slotH = Math.min(52, (chH + 6) / shown.length)
  const sY = topY + Math.max(0, (chH - slotH * shown.length) / 2)
  shown.forEach((c, idx) =>
    drawObserveCallout(
      ctx,
      chX + chW - 10,
      c.y,
      rightX,
      sY + idx * slotH,
      c.color,
      c.title,
      c.l1,
      c.l2,
      W,
      idx < shown.length - 1,
      slotH,
    ),
  )
  setFooter(
    `<strong>主腔：</strong>${Math.round(tempC)}°C · ${cSt.extCount + 1}格腔体`,
    `气压 ${pressB.toFixed(1)}/${cSt.maxBar}bar`,
    h.activeRuleId ? thermalStatus(h) || '反应中' : h.boilingNow ? '沸腾产汽' : isHeating ? '供热中' : '待机',
  )
}
