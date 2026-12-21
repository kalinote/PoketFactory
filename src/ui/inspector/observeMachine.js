import {
  AMBIENT_TEMP,
  CAST_MOLDS,
  DIR_ARROWS,
  INTAKE_BASE_RPM,
  PACKER_DEFAULT_COUNT,
  PACKER_DEFAULT_INTERVAL,
  PACKER_MAX_ITEMS,
  STORAGE_CAP,
} from '@/data/balance'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { CHEMICAL_REACTIONS, ELECTROCHEM_SYSTEMS } from '@/data/reactions'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import {
  ensureFluidsMap,
  getFluidCap,
  getFluidMapKind,
  getFluidTotal,
  getGasCapSL,
  getMaxBarForType,
  getPrimaryFluidKey,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { formatPower } from '@/core/format'
import { game } from '@/app/session'
import { getBridgeAxisInfo } from '@/buildings/connections'
import { getChamberHost, getChamberStats } from '@/buildings/chambers'
import { getEnvTemp, getEnvWindSpeed } from '@/simulation/environment/temperature'
import { getGasSepOutMask, getPortFilterList } from '@/buildings/ports'
import { isPortClosed } from '@/buildings/masks'
import { getOre } from '@/world/grid'
import { isBeltType, isThermalChamber } from '@/buildings/kinds'
import { storageItemKey } from '@/buildings/items'

function drawObserveCallout(
  ctx,
  dotX,
  dotY,
  rightX,
  cardY,
  color,
  title,
  line1,
  line2,
  W,
  drawDivider,
  slotH,
) {
  const swatchY = cardY + 12
  const elbowX = dotX + 18
  const lineEndX = rightX - 5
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
  ctx.fillStyle = '#0f172a'
  ctx.beginPath()
  ctx.arc(dotX, dotY, 3.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#f8fafc'
  ctx.lineWidth = 1.4
  ctx.stroke()

  ctx.fillStyle = color
  ctx.beginPath()
  if (ctx.roundRect) ctx.roundRect(rightX, swatchY - 7, 12, 12, 3)
  else ctx.rect(rightX, swatchY - 7, 12, 12)
  ctx.fill()
  ctx.strokeStyle = '#e2e8f0'
  ctx.lineWidth = 1
  ctx.stroke()

  const tx = rightX + 17
  const maxW = Math.max(76, W - tx - 4)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#f1f5f9'
  ctx.font = '700 11px sans-serif'
  ctx.fillText(title, tx, swatchY, maxW)
  ctx.fillStyle = '#cbd5e1'
  ctx.font = '600 10px sans-serif'
  ctx.fillText(line1, tx, swatchY + 13, maxW)
  if (line2) {
    ctx.fillStyle = '#93a4c3'
    ctx.font = '500 9.5px sans-serif'
    ctx.fillText(line2, tx, swatchY + 24, maxW)
  }
  if (drawDivider) {
    ctx.strokeStyle = 'rgba(148,163,184,0.16)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(rightX, cardY + slotH - 3)
    ctx.lineTo(W - 6, cardY + slotH - 3)
    ctx.stroke()
  }
}

export function drawGenericBuildingObserve(ctx, W, H, footer, b, gx, gy, t) {
  const setFooter = (leftHtml, pill1, pill2, c1 = 'top-p', c2 = 'bot-p') => {
    if (!footer) return
    footer.innerHTML = `
            <div>${leftHtml}</div>
            <div class="tank-obs-pills">
              ${pill1 ? `<span class="tank-obs-pill ${c1}">${pill1}</span>` : ''}
              ${pill2 ? `<span class="tank-obs-pill ${c2}">${pill2}</span>` : ''}
            </div>`
  }

  // 1. Thermal Chamber (smelter / furnace / chamber_ext)
  if (isThermalChamber(b.type) || b.type === 'chamber_ext') {
    const hostObj = b.type === 'chamber_ext' ? getChamberHost(game, gx, gy) : { x: gx, y: gy, b }
    const h = hostObj ? hostObj.b : null
    if (!h) {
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
    const gMap = {}
    for (const [k, v] of Object.entries(h.gasesIn || {})) if (v > 0.5) gMap[k] = (gMap[k] || 0) + v
    for (const [k, v] of Object.entries(h.gasOutBuf || {})) if (v > 0.5) gMap[k] = (gMap[k] || 0) + v
    const gEntries = Object.entries(gMap).sort((a, c) => c[1] - a[1])
    const gTot = gEntries.reduce((s, [, v]) => s + v, 0)
    const waterL = h.waterInL || 0
    const ch3ohL = h.ch3ohInL || 0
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
    const liqH =
      liqOutTot > 0.01 ? Math.max(16, Math.min(chH * 0.38, (liqOutTot / maxLiqRef) * chH * 0.38)) : 0
    const liqY0 = botY - heatH - solH - liqH
    const maxW = 2.5 + cSt.extCount * 1.5
    const feedLiqL = waterL + ch3ohL
    const watH = feedLiqL > 0.01 ? Math.max(14, Math.min(chH * 0.32, (feedLiqL / maxW) * chH * 0.32)) : 0
    const watY0 = liqY0 - watH
    if (gTot > 0.5) {
      const topGas = FLUIDS[gEntries[0][0]] || FLUIDS.steam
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
      const topLiqKey = liqEntries[0][0]
      const topLiqDef = FLUIDS[topLiqKey] || { color: '#fb923c' }
      const isMolten = topLiqKey.startsWith('molten_')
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
        const sDef = ITEMS[allSol[i].type]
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
        .map(([k, v]) => `${FLUIDS[k].formula}:${v.toFixed(0)}`)
        .join(' ')
      cards.push({
        y: topY + Math.max(14, (watY0 - topY) * 0.45),
        color: FLUIDS[gEntries[0][0]].color,
        title: '腔内气体',
        l1: `${gTot.toFixed(0)} SL`,
        l2: gStr,
      })
    }
    if (waterL > 0.01) {
      cards.push({
        y: watY0 + watH / 2,
        color: '#38bdf8',
        title: '液态水 (H₂O)',
        l1: `${waterL.toFixed(2)} / ${maxW.toFixed(1)} L`,
        l2: h.boilingNow ? '连续沸腾产汽中' : '加热升温中',
      })
    }
    if (ch3ohL > 0.01) {
      cards.push({
        y: watY0 + watH / 2,
        color: FLUIDS.ch3oh?.color || '#c084fc',
        title: '甲醇进液',
        l1: `${ch3ohL.toFixed(2)} L`,
        l2: '待反应进料',
      })
    }
    if (liqEntries.length > 0) {
      const pDef = FLUIDS[liqEntries[0][0]] || { name: liqEntries[0][0], color: '#fb923c' }
      const isMolten = liqEntries[0][0].startsWith('molten_')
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
      const sm = {}
      for (const s of allSol) sm[s.type] = (sm[s.type] || 0) + 1
      const sTxt = Object.entries(sm)
        .map(([k, c]) => `${ITEMS[k]?.name || k}×${c}`)
        .join(' ')
      cards.push({
        y: botY - heatH - solH / 2,
        color: ITEMS[allSol[0].type]?.color || '#cbd5e1',
        title: `固体 (${(h.solids || []).length}/${cSt.solidCap})`,
        l1: sTxt,
        l2: (h.outputQueue || []).length ? `待出产物 ${(h.outputQueue || []).length} 块` : '参与反应/燃料',
      })
    }
    const rxn = h.activeRuleId
      ? CHEMICAL_REACTIONS[h.activeRuleId]
      : h.gasifyingNow
        ? CHEMICAL_REACTIONS.water_gas_reaction
        : h.boilingNow
          ? CHEMICAL_REACTIONS.water_vaporization
          : null
    cards.push({
      y: botY - 8,
      color: isHeating ? '#fb923c' : '#64748b',
      title: rxn ? rxn.name : '热源状态',
      l1: rxn ? `${Math.round((h.progress || 0) * 100)}% 反应中` : isHeating ? '持续供热中' : '保温待机',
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
      h.activeRuleId ? '反应中' : h.boilingNow ? '沸腾产汽' : isHeating ? '供热中' : '待机',
    )
    return
  }

  // 2. Pipe / HP Pipe / Valve
  if (b.type === 'pipe' || b.type === 'insulated_pipe' || b.type === 'hp_pipe' || b.type === 'valve') {
    const fMap = ensureFluidsMap(b)
    const tot = syncLegacyFluidFields(b)
    const kind = getFluidMapKind(fMap)
    const isHP = b.type === 'hp_pipe'
    const cap = kind === 'gas' ? getGasCapSL(b.type) : getFluidCap(b.type)
    const fill = Math.min(1, tot / Math.max(1, cap))
    const pX = 20,
      pY = 66,
      pW = W - 40,
      pH = 74
    const pColor = b.fluidType && FLUIDS[b.fluidType] ? FLUIDS[b.fluidType].color : '#334155'

    ctx.fillStyle = '#070d19'
    ctx.fillRect(pX, pY, pW, pH)
    if (tot > 0.01) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(pX, pY, pW, pH)
      ctx.clip()
      const fh = kind === 'gas' ? pH : Math.max(8, pH * fill)
      ctx.fillStyle = pColor + (kind === 'gas' ? '55' : 'cc')
      ctx.fillRect(pX, pY + pH - fh, pW, fh)
      // Animated flow streaks
      const flowSpeed = Math.min(120, 20 + (b.lastFlowLS || 0) * 1.5)
      ctx.strokeStyle = 'rgba(255,255,255,0.45)'
      ctx.lineWidth = 2
      for (let i = 0; i < 6; i++) {
        const sx = pX + ((t * flowSpeed + i * (pW / 6)) % pW)
        const sy = pY + pH - fh * (0.25 + (i % 3) * 0.25)
        ctx.beginPath()
        ctx.moveTo(sx - 12, sy)
        ctx.lineTo(sx + 10, sy)
        ctx.stroke()
      }
      ctx.restore()
    } else {
      ctx.fillStyle = '#475569'
      ctx.font = '600 12px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('管内空置', W / 2, pY + pH / 2)
    }
    // Valve shutter gate in center
    if (b.type === 'valve') {
      const openFrac = b.open ? (b.flowRate ?? 1.0) : 0
      const gateH = pH * (1 - openFrac)
      ctx.fillStyle = b.open ? '#34d399' : '#ef4444'
      ctx.fillRect(W / 2 - 5, pY, 10, gateH)
      ctx.fillStyle = '#e2e8f0'
      ctx.font = '700 10.5px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(b.open ? `阀开度 ${Math.round(openFrac * 100)}%` : '阀门关闭', W / 2, pY - 14)
    }
    ctx.strokeStyle = isHP ? '#f59e0b' : '#38bdf8'
    ctx.lineWidth = 2.5
    ctx.strokeRect(pX, pY, pW, pH)

    // Composition legend below pipe
    const entries = Object.entries(fMap)
      .filter(([, v]) => v > 0.05)
      .sort((a, c) => c[1] - a[1])
    ctx.font = '600 11px sans-serif'
    ctx.textAlign = 'left'
    ctx.fillStyle = '#cbd5e1'
    if (entries.length > 0) {
      const compStr = entries
        .map(
          ([k, v]) =>
            `${FLUIDS[k].name}(${FLUIDS[k].formula}) ${kind === 'gas' ? v.toFixed(0) + 'SL' : v.toFixed(1) + 'L'} (${Math.round((v / tot) * 100)}%)`,
        )
        .join('  ·  ')
      ctx.fillText(`管内介质：${compStr}`, pX, pY + pH + 26, pW)
      ctx.fillStyle = '#93a4c3'
      ctx.fillText(
        `流速：${(b.lastFlowLS || 0).toFixed(1)} ${kind === 'gas' ? 'SL/s' : 'L/s'}   ·   温度：${(b.temp ?? AMBIENT_TEMP).toFixed(1)}°C`,
        pX,
        pY + pH + 46,
        pW,
      )
    } else {
      ctx.fillStyle = '#93a4c3'
      ctx.fillText(
        `容积：${getFluidCap(b.type)}L · 耐压上限 ${getMaxBarForType(b.type)} bar`,
        pX,
        pY + pH + 28,
        pW,
      )
    }
    setFooter(
      `<strong>${isHP ? '高压管' : b.type === 'insulated_pipe' ? '🧱 隔热管(散热1/18)' : b.type === 'valve' ? '管道阀' : '低压管'}：</strong>${(fill * 100).toFixed(1)}% 满`,
      `压力 ${(b.pressure || 0).toFixed(2)} bar`,
      `${(b.temp ?? AMBIENT_TEMP).toFixed(1)}°C`,
    )
    return
  }

  // 3. Storage Box (缓存箱)
  if (b.type === 'storage') {
    const items = b.items || []
    const counts = {}
    for (const it of items) {
      const k = storageItemKey(it)
      counts[k] = (counts[k] || 0) + 1
    }
    const entries = Object.entries(counts).sort((a, c) => c[1] - a[1])
    const topY = 24,
      botY = H - 14,
      boxH = botY - topY,
      axisX = 40,
      boxX = 50,
      boxW = Math.min(126, Math.max(92, Math.round(W * 0.29)))
    const rightX = boxX + boxW + 28
    ctx.fillStyle = '#cbd5e1'
    ctx.font = '700 10px sans-serif'
    ctx.textAlign = 'left'
    ctx.fillText('存量/个', 4, 12)
    ctx.strokeStyle = '#475569'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(axisX, topY)
    ctx.lineTo(axisX, botY)
    ctx.stroke()
    ctx.font = '600 9.5px sans-serif'
    ctx.textAlign = 'right'
    ctx.fillStyle = '#94a3b8'
    for (const v of [0, 8, 16, 24, STORAGE_CAP]) {
      const yy = botY - (v / STORAGE_CAP) * boxH
      ctx.fillText(String(v), axisX - 6, yy)
    }
    ctx.fillStyle = '#070d19'
    ctx.fillRect(boxX, topY, boxW, boxH)
    let curY = botY
    const bands = []
    for (const [k, cnt] of entries) {
      const bh = Math.max(10, (cnt / STORAGE_CAP) * boxH)
      const y0 = Math.max(topY, curY - bh)
      const col = (ITEMS[k] && ITEMS[k].color) || '#94a3b8'
      ctx.fillStyle = col + 'cc'
      ctx.fillRect(boxX + 1, y0, boxW - 2, curY - y0)
      ctx.strokeStyle = 'rgba(241,245,249,0.5)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(boxX, y0)
      ctx.lineTo(boxX + boxW, y0)
      ctx.stroke()
      bands.unshift({
        y: (y0 + curY) / 2,
        color: col,
        title: ITEMS[k]?.name || k,
        l1: `${cnt} 个 (${((cnt / STORAGE_CAP) * 100).toFixed(1)}%)`,
        l2: `价值 $${(ITEMS[k]?.value || 0) * cnt}`,
      })
      curY = y0
    }
    if (entries.length === 0) {
      ctx.fillStyle = '#475569'
      ctx.font = '600 11px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('缓存箱为空', boxX + boxW / 2, topY + boxH / 2)
    }
    ctx.strokeStyle = '#38bdf8'
    ctx.lineWidth = 2
    ctx.strokeRect(boxX, topY, boxW, boxH)
    const shown = bands.slice(0, 4)
    const slotH = shown.length ? Math.min(52, (boxH + 6) / shown.length) : 50
    const sY = topY + Math.max(0, (boxH - slotH * shown.length) / 2)
    shown.forEach((c, idx) =>
      drawObserveCallout(
        ctx,
        boxX + boxW - 10,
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
      `<strong>总存量：</strong>${items.length} / ${STORAGE_CAP} 个 (${Math.round((items.length / STORAGE_CAP) * 100)}%)`,
      b.outPaused ? '暂停输出' : '正常出料',
      `${entries.length} 种物品`,
    )
    return
  }

  // 4b. Casting Machine (铸造机: molten crucible -> pouring stream -> gear mold cooling!)
  if (b.type === 'caster') {
    const mold = CAST_MOLDS.find((m) => m.id === (b.mold || 'gear')) || CAST_MOLDS[0]
    const fMap = b.inFluids || {}
    const totL = getFluidTotal(fMap)
    const entries = Object.entries(fMap)
      .filter(([, v]) => v > 0.01)
      .sort((a, c) => c[1] - a[1])
    const cruX = 24,
      cruY = 34,
      cruW = 86,
      cruH = 112
    // Left molten crucible
    ctx.fillStyle = '#070d19'
    ctx.fillRect(cruX, cruY, cruW, cruH)
    if (totL > 0.01) {
      const fh = Math.max(10, Math.min(cruH - 4, (totL / 6.0) * (cruH - 4)))
      const liqCol = (entries[0] && FLUIDS[entries[0][0]]?.color) || '#fb7185'
      ctx.fillStyle = liqCol + 'dd'
      ctx.fillRect(cruX + 2, cruY + cruH - fh, cruW - 4, fh - 2)
      // Shimmering molten surface
      ctx.strokeStyle = 'rgba(255,255,255,0.65)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      for (let wx = 2; wx <= cruW - 2; wx += 6) {
        const wy = cruY + cruH - fh + Math.sin(t * 4 + wx * 0.14) * 1.4
        if (wx === 2) ctx.moveTo(cruX + wx, wy)
        else ctx.lineTo(cruX + wx, wy)
      }
      ctx.stroke()
    }
    ctx.strokeStyle = '#f97316'
    ctx.lineWidth = 2
    ctx.strokeRect(cruX, cruY, cruW, cruH)
    ctx.fillStyle = '#cbd5e1'
    ctx.font = '700 10px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(`坩埚 ${totL.toFixed(1)}/6.0L`, cruX + cruW / 2, cruY - 10)

    // Center molten pouring stream into mold cavity
    const mX = W * 0.56,
      mY = 92
    const pourCol =
      (b.activeMat && b.activeMat.color) || (entries[0] && FLUIDS[entries[0][0]]?.color) || '#fb923c'
    if (b.crafting) {
      ctx.strokeStyle = pourCol
      ctx.lineWidth = 5
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(cruX + cruW, cruY + 26)
      ctx.quadraticCurveTo((cruX + cruW + mX) / 2, cruY + 18, mX, mY - 22)
      ctx.stroke()
      // Falling molten droplets
      ctx.fillStyle = '#fef08a'
      const dropY = mY - 26 + ((t * 52) % 30)
      ctx.beginPath()
      ctx.arc(mX, dropY, 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
    // Gear mold cavity + fill progress
    ctx.save()
    ctx.translate(mX, mY)
    ctx.beginPath()
    ctx.arc(0, 0, 34, 0, Math.PI * 2)
    ctx.fillStyle = '#0f172a'
    ctx.fill()
    ctx.strokeStyle = b.crafting ? '#fb923c' : '#475569'
    ctx.lineWidth = 2.5
    ctx.stroke()
    // Progress ring
    ctx.beginPath()
    ctx.arc(0, 0, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, b.progress || 0))
    ctx.strokeStyle = pourCol
    ctx.lineWidth = 4.5
    ctx.stroke()
    // Gear silhouette inside mold
    ctx.fillStyle = b.crafting || b.outputMat ? pourCol : '#334155'
    for (let g = 0; g < 8; g++) {
      const a = (g / 8) * Math.PI * 2 + (b.crafting ? t * 0.6 : 0)
      ctx.save()
      ctx.rotate(a)
      ctx.fillRect(-3.5, -20, 7, 8)
      ctx.restore()
    }
    ctx.beginPath()
    ctx.arc(0, 0, 14, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#0f172a'
    ctx.beginPath()
    ctx.arc(0, 0, 5.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()

    // Right info text
    const curMat = b.activeMat || b.outputMat
    ctx.textAlign = 'left'
    ctx.fillStyle = '#f1f5f9'
    ctx.font = '700 11px sans-serif'
    const infoX = mX + 46,
      maxIW = Math.max(70, W - infoX - 6)
    ctx.fillText(curMat ? curMat.fullName : mold.name, infoX, 66, maxIW)
    ctx.fillStyle = '#cbd5e1'
    ctx.font = '600 10px sans-serif'
    ctx.fillText(curMat ? `${curMat.formula} · $${curMat.value}` : `需 ${mold.needL}L 液体`, infoX, 84, maxIW)
    const bodyT = Math.round(typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP)
    const castT = Math.round(typeof b.castTemp === 'number' ? b.castTemp : bodyT)
    const meltLim = curMat && typeof curMat.meltC === 'number' ? curMat.meltC : null
    ctx.fillStyle = '#93a4c3'
    ctx.font = '500 9.5px sans-serif'
    ctx.fillText(
      b.crafting && meltLim !== null ? `模腔 ${castT}°C / 凝固≤${meltLim}°C` : `机体 ${bodyT}°C · 靠散热凝固`,
      infoX,
      102,
      maxIW,
    )

    // Composition bar at bottom
    ctx.textAlign = 'left'
    ctx.fillStyle = '#93a4c3'
    ctx.font = '600 10.5px sans-serif'
    const compTxt = entries.length
      ? `坩埚 ${Math.round(b.inTemp ?? bodyT)}°C：` +
        entries.map(([k, v]) => `${FLUIDS[k]?.name || k} ${Math.round((v / totL) * 100)}%`).join(' + ')
      : '任意液体降至凝固点以下即可脱模（可接导热管辅助降温）'
    ctx.fillText(compTxt, 20, H - 18, W - 40)
    setFooter(
      `<strong>机体：</strong>${bodyT}°C · ${mold.name}`,
      b.crafting && meltLim !== null
        ? `模腔 ${castT}°C→≤${meltLim}°C`
        : curMat
          ? curMat.fullName
          : `存液 ${totL.toFixed(1)}L`,
      b.crafting
        ? castT > (meltLim ?? 9999)
          ? '等待冷却'
          : `${Math.round((b.progress || 0) * 100)}%`
        : b.powered
          ? '待浇注'
          : '未供电',
    )
    return
  }

  // 4. Assembler (组装机)
  if (b.type === 'assembler') {
    const rec = ASSEMBLER_RECIPES[b.recipe] || ASSEMBLER_RECIPES.circuit
    const inKeys = Object.entries(rec.inputs)
    const cx = W * 0.52,
      cy = H * 0.48
    // Left input boxes
    inKeys.forEach(([k, need], idx) => {
      const have = b.buffer[k] || 0
      const bx = 18,
        by = 36 + idx * 68,
        bw = 96,
        bh = 52
      ctx.fillStyle = '#0f172a'
      ctx.fillRect(bx, by, bw, bh)
      ctx.fillStyle = (ITEMS[k]?.color || '#38bdf8') + '44'
      ctx.fillRect(bx, by + bh - bh * Math.min(1, have / need), bw, bh * Math.min(1, have / need))
      ctx.strokeStyle = have >= need ? '#34d399' : '#475569'
      ctx.lineWidth = 1.6
      ctx.strokeRect(bx, by, bw, bh)
      ctx.fillStyle = '#f1f5f9'
      ctx.font = '700 11px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(ITEMS[k]?.name || k, bx + bw / 2, by + 18)
      ctx.fillStyle = '#cbd5e1'
      ctx.font = '600 11px sans-serif'
      ctx.fillText(`${have} / ${need}`, bx + bw / 2, by + 37)
      // Flow arrow to center
      ctx.strokeStyle = '#64748b'
      ctx.lineWidth = 1.8
      ctx.beginPath()
      ctx.moveTo(bx + bw, by + bh / 2)
      ctx.lineTo(cx - 34, cy)
      ctx.stroke()
    })
    // Center rotating gear + progress ring
    ctx.save()
    ctx.translate(cx, cy)
    ctx.beginPath()
    ctx.arc(0, 0, 30, 0, Math.PI * 2)
    ctx.fillStyle = '#0f172a'
    ctx.fill()
    ctx.strokeStyle = '#334155'
    ctx.lineWidth = 5
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(0, 0, 30, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, b.progress || 0))
    ctx.strokeStyle = b.crafting ? '#38bdf8' : '#64748b'
    ctx.lineWidth = 5
    ctx.stroke()
    ctx.rotate(b.crafting ? t * 2.6 : 0)
    ctx.strokeStyle = '#94a3b8'
    ctx.lineWidth = 2.5
    for (let g = 0; g < 6; g++) {
      const a = (g / 6) * Math.PI * 2
      ctx.beginPath()
      ctx.moveTo(Math.cos(a) * 8, Math.sin(a) * 8)
      ctx.lineTo(Math.cos(a) * 18, Math.sin(a) * 18)
      ctx.stroke()
    }
    ctx.restore()
    ctx.fillStyle = '#e2e8f0'
    ctx.font = '700 10px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(b.crafting ? `${Math.round((b.progress || 0) * 100)}%` : '待料', cx, cy + 44)
    // Right output box
    const ox = W - 106,
      oy = cy - 28,
      ow = 88,
      oh = 56
    ctx.strokeStyle = '#64748b'
    ctx.lineWidth = 1.8
    ctx.beginPath()
    ctx.moveTo(cx + 32, cy)
    ctx.lineTo(ox, cy)
    ctx.stroke()
    ctx.fillStyle = '#0f172a'
    ctx.fillRect(ox, oy, ow, oh)
    ctx.strokeStyle = b.outputItem ? '#fbbf24' : '#38bdf8'
    ctx.lineWidth = 1.8
    ctx.strokeRect(ox, oy, ow, oh)
    ctx.fillStyle = ITEMS[rec.output]?.color || '#38bdf8'
    ctx.beginPath()
    ctx.arc(ox + ow / 2, oy + 20, 7, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#f1f5f9'
    ctx.font = '700 11px sans-serif'
    ctx.fillText(rec.name, ox + ow / 2, oy + 42)
    setFooter(
      `<strong>配方：</strong>${rec.name}`,
      b.crafting ? '加工中' : b.outputItem ? '待输出' : '等待原料',
      b.powered ? '已供电' : '未供电',
    )
    return
  }

  // 5. Electrolyzer (电解槽)
  if (b.type === 'electrolyzer') {
    const wL = b.waterInL || 0
    const cx = W / 2,
      topY = 26,
      botY = H - 18,
      tw = 160,
      tx = cx - tw / 2,
      th = botY - topY
    ctx.fillStyle = '#070d19'
    ctx.fillRect(tx, topY, tw, th)
    const wh = Math.max(12, Math.min(th * 0.72, (wL / 2.0) * th * 0.72))
    ctx.fillStyle = 'rgba(56,189,248,0.55)'
    ctx.fillRect(tx, botY - wh, tw, wh)
    // Two electrodes
    ctx.fillStyle = '#64748b'
    ctx.fillRect(tx + 34, topY + 18, 12, th - 32)
    ctx.fillRect(tx + tw - 46, topY + 18, 12, th - 32)
    ctx.fillStyle = '#f8fafc'
    ctx.font = '700 10px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('- 2H₂', tx + 40, topY + 12)
    ctx.fillText('+ O₂', tx + tw - 40, topY + 12)
    if (b.working) {
      for (let i = 0; i < 6; i++) {
        const by = botY - 10 - ((t * 42 + i * 24) % Math.max(20, th - 26))
        ctx.fillStyle = '#a78bfa'
        ctx.beginPath()
        ctx.arc(tx + 40 + Math.sin(t * 5 + i) * 6, by, 2.2, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#38bdf8'
        ctx.beginPath()
        ctx.arc(tx + tw - 40 + Math.cos(t * 5 + i) * 6, by, 2.2, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.strokeStyle = '#38bdf8'
    ctx.lineWidth = 2
    ctx.strokeRect(tx, topY, tw, th)
    setFooter(
      `<strong>电解池存水：</strong>${(wL * 1000).toFixed(0)} mL`,
      '2H₂O → 2H₂ + O₂',
      b.working ? '电解产气中' : '待机',
    )
    return
  }

  // 5b. Electrochemical Cell (通用电化学槽 / 电池壳)
  if (b.type === 'cell') {
    const cx = W / 2,
      topY = 24,
      botY = H - 18,
      tw = 196,
      tx = cx - tw / 2,
      th = botY - topY
    ctx.fillStyle = '#070d19'
    ctx.fillRect(tx, topY, tw, th)
    const elTot = getFluidTotal(b.electrolyte || {})
    const elKey = getPrimaryFluidKey(b.electrolyte || {}) || 'h2so4'
    const elCol = elKey === 'h2so4' ? 'rgba(163, 230, 53, 0.45)' : 'rgba(56, 189, 248, 0.45)'
    if (elTot > 0.02) {
      const lh = Math.max(12, Math.min(th * 0.72, (elTot / 20) * th * 0.72))
      ctx.fillStyle = elCol
      ctx.fillRect(tx + 2, botY - lh, tw - 4, lh)
    }
    const anCnt = (b.anode || []).length
    const caCnt = (b.cathode || []).length
    const anType = anCnt > 0 ? b.anode[0].type : null
    const caType = caCnt > 0 ? b.cathode[0].type : null
    ctx.fillStyle =
      anType === 'lead_ingot'
        ? '#818cf8'
        : anType === 'pbso4'
          ? '#e2e8f0'
          : anType === 'iron_ingot'
            ? '#94a3b8'
            : anType === 'coal'
              ? '#334155'
              : '#1e293b'
    ctx.fillRect(tx + 26, topY + 20, 16, th - 34)
    ctx.strokeStyle = anCnt > 0 ? '#38bdf8' : '#475569'
    ctx.lineWidth = 1.5
    ctx.strokeRect(tx + 26, topY + 20, 16, th - 34)

    ctx.fillStyle =
      caType === 'pbo2'
        ? '#7c2d12'
        : caType === 'pbso4'
          ? '#e2e8f0'
          : caType === 'copper_ingot'
            ? '#d97706'
            : caType === 'coal'
              ? '#334155'
              : '#1e293b'
    ctx.fillRect(tx + tw - 42, topY + 20, 16, th - 34)
    ctx.strokeStyle = caCnt > 0 ? '#fbbf24' : '#475569'
    ctx.lineWidth = 1.5
    ctx.strokeRect(tx + tw - 42, topY + 20, 16, th - 34)

    ctx.fillStyle = '#e2e8f0'
    ctx.font = '700 10px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(`负极(-) ${anType ? ITEMS[anType].name + '×' + anCnt : '空'}`, tx + 44, topY + 13)
    ctx.fillText(`正极(+) ${caType ? ITEMS[caType].name + '×' + caCnt : '空'}`, tx + tw - 44, topY + 13)

    const isDischarging = (b.genKW || 0) > 0
    const isCharging = (b.chargeKW || 0) > 0
    if (isDischarging || isCharging) {
      ctx.strokeStyle = isCharging ? '#38bdf8' : '#fde047'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(tx + 34, topY + 20)
      ctx.lineTo(tx + 34, topY + 5)
      ctx.lineTo(tx + tw - 34, topY + 5)
      ctx.lineTo(tx + tw - 34, topY + 20)
      ctx.stroke()
      for (let i = 0; i < 4; i++) {
        const span = tw - 68
        const offset = (t * 55 + i * 32) % span
        const ex = isCharging ? tx + tw - 34 - offset : tx + 34 + offset
        ctx.fillStyle = isCharging ? '#38bdf8' : '#fde047'
        ctx.beginPath()
        ctx.arc(ex, topY + 5, 2.5, 0, Math.PI * 2)
        ctx.fill()
      }
      for (let i = 0; i < 6; i++) {
        const span = tw - 104
        const offset = (t * 28 + i * 18) % span
        const bx = isCharging ? tx + tw - 52 - offset : tx + 52 + offset
        const by = botY - 12 - (i % 3) * 14
        ctx.fillStyle = isCharging
          ? '#38bdf8'
          : b.activeSystemId === 'h2_o2_fuel_cell'
            ? '#38bdf8'
            : b.activeSystemId === 'dmfc_methanol'
              ? '#2dd4bf'
              : '#a3e635'
        ctx.beginPath()
        ctx.arc(bx, by, 2.2, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.strokeStyle = isCharging ? '#38bdf8' : isDischarging ? '#a3e635' : '#475569'
    ctx.lineWidth = 2
    ctx.strokeRect(tx, topY, tw, th)
    const sys = b.activeSystemId ? ELECTROCHEM_SYSTEMS[b.activeSystemId] : null
    const elStr = elTot > 0.02 ? `${FLUIDS[elKey]?.name || elKey} ${elTot.toFixed(1)}L` : '无电解液'
    const gasH2 = Math.round(b.gasIn?.h2 || 0),
      gasO2 = Math.round(b.gasIn?.o2 || 0)
    const gasStr = gasH2 > 0 || gasO2 > 0 ? ` · H₂:${gasH2} O₂:${gasO2}SL` : ''
    const socLbl = sys && sys.id === 'lead_acid_battery' ? ` · SOC ${b.socPct || 0}%` : ''
    const statLbl = isCharging
      ? `充电 -${formatPower(b.chargeKW)} · ${Math.round(b.temp ?? AMBIENT_TEMP)}°C`
      : isDischarging
        ? `放电 +${formatPower(b.genKW)} · ${Math.round(b.temp ?? AMBIENT_TEMP)}°C`
        : '待机'
    setFooter(
      `<strong>电解质：</strong>${elStr}${gasStr}`,
      sys ? `${sys.name} (${sys.voltageV}V)${socLbl}` : '待装填电极/电解质',
      statLbl,
    )
    return
  }

  // 6. All other I/O machines (turbines, compressor, regulator, gas_sep, miner, pump, intake, belt, splitter, merger, bridge, heat_exchanger, steam_trap, vent, coal_gen)
  const cx = W / 2,
    cy = H / 2 - 4
  const active = !!(
    b.working ||
    (b.genKW || 0) > 0 ||
    b.venting ||
    b.draining ||
    b.burning ||
    b.item ||
    b.nsPulse > 0 ||
    b.ewPulse > 0
  )
  // Inlet & outlet schematic tracks
  ctx.strokeStyle = '#334155'
  ctx.lineWidth = 14
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(24, cy)
  ctx.lineTo(W - 24, cy)
  ctx.stroke()
  if (b.type === 'bridge') {
    ctx.beginPath()
    ctx.moveTo(cx, 24)
    ctx.lineTo(cx, H - 24)
    ctx.stroke()
  }
  // Moving flow particles along horizontal channel
  const flowCol =
    b.type === 'hydro_turbine' || b.type === 'pump' || b.type === 'steam_trap'
      ? '#38bdf8'
      : b.type === 'compressor' ||
          b.type === 'regulator' ||
          b.type === 'heat_exchanger' ||
          b.type === 'heat_pipe'
        ? '#f59e0b'
        : b.type === 'gas_sep' || b.type === 'turbine'
          ? '#a78bfa'
          : '#60a5fa'
  if (active) {
    ctx.fillStyle = flowCol
    for (let i = 0; i < 6; i++) {
      const px = 28 + ((t * 70 + i * ((W - 56) / 6)) % (W - 56))
      ctx.beginPath()
      ctx.arc(px, cy, 3.2, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  // Central animated core (rotor / fan / gear / bridge cross)
  ctx.save()
  ctx.translate(cx, cy)
  ctx.beginPath()
  ctx.arc(0, 0, 38, 0, Math.PI * 2)
  ctx.fillStyle = '#0f172a'
  ctx.fill()
  ctx.strokeStyle = active ? flowCol : '#475569'
  ctx.lineWidth = 2.4
  ctx.stroke()
  const spin =
    b.type === 'turbine' || b.type === 'hydro_turbine'
      ? t * (0.6 + (b.rotorSpeed || 0) * 9)
      : active
        ? t * 3.5
        : 0
  ctx.rotate(spin)
  ctx.strokeStyle = active ? '#e2e8f0' : '#64748b'
  ctx.lineWidth = 3
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(Math.cos(a) * 24, Math.sin(a) * 24)
    ctx.stroke()
  }
  ctx.restore()

  // Top & bottom live readouts
  ctx.fillStyle = '#e2e8f0'
  ctx.font = '700 12px sans-serif'
  ctx.textAlign = 'center'
  let topTxt = '实时输入 / 输出运转观察',
    botTxt = ''
  if (b.type === 'turbine' || b.type === 'hydro_turbine') {
    topTxt = `${b.type === 'turbine' ? '气轮转子' : '水轮转子'}转速 ${Math.round((b.rotorSpeed || 0) * 100)}%`
    botTxt = `当前发电：+${formatPower(Math.round(b.genKW || 0))} · 入口 ${Math.round(b.lastInTemp || AMBIENT_TEMP)}°C / ${(b.lastInPress || 0).toFixed(1)}bar`
  } else if (b.type === 'bridge') {
    const ns = getBridgeAxisInfo(game, gx, gy, 0),
      ew = getBridgeAxisInfo(game, gx, gy, 1)
    topTxt = `南北通道(↕)：${ns.label}`
    botTxt = `东西通道(↔)：${ew.label}`
  } else if (b.type === 'gas_sep') {
    const gsOmO = getGasSepOutMask(b)
    const fltO = []
    for (let d = 0; d < 4; d++) {
      if (isPortClosed(b, d) || (gsOmO & (1 << d)) === 0) continue
      for (const gk of getPortFilterList(b, d))
        if (FLUIDS[gk]?.kind === 'gas' && !fltO.includes(gk)) fltO.push(gk)
    }
    topTxt =
      fltO.length > 0
        ? `气体过滤：${fltO.map((k) => FLUIDS[k].formula).join(' / ')}`
        : '气体分流（请在接口页配置过滤）'
    botTxt = '仅允许气体出入 · 白名单口出纯气，空过滤口出余气'
  } else if (b.type === 'heat_pipe') {
    topTxt = `导热管核心温度：${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 导热 ${Math.round(b.lastTransferKW || 0)}kW`
    botTxt = '高温→低温高效导热（随距离有热损）· 不传输固体/流体'
  } else if (b.type === 'heat_exchanger') {
    const hxVolO = getFluidTotal(b.fluids || {})
    const hxWbO = getEnvWindSpeed(game, gx, gy)
    topTxt =
      `换热核心：${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 空气 ${Math.round(getEnvTemp(game, gx, gy))}°C` +
      (hxWbO > 0.1 ? ` · 风速 ${hxWbO.toFixed(1)}×` : '')
    const hxKindO = getFluidMapKind(b.fluids || {})
    const hxUnitO = hxKindO === 'gas' ? 'SL' : 'L'
    botTxt =
      hxVolO > 0.01
        ? `管程流体：${FLUIDS[b.fluidType]?.name || ''} ${hxKindO === 'gas' ? hxVolO.toFixed(0) : hxVolO.toFixed(1)}${hxUnitO} · 与外界空气高速换热中`
        : '支持导热与低压气/液通流 · 内部流体与外界高速换热'
  } else if (b.type === 'packer') {
    const isUnpack = b.mode === 'unpack'
    if (isUnpack) {
      topTxt = `模式：解包 · 待输出队列 ${(b.outQueue || []).length} 件`
      botTxt = `从三面接收货包，向 ${DIR_ARROWS[b.dir]} 方向逐件拆出`
    } else if (b.packPolicy === 'timer') {
      const iv = b.packIntervalSec ?? PACKER_DEFAULT_INTERVAL
      topTxt = `模式：定时发包 (${iv}s) · 当前缓存 ${(b.buf || []).length}/${PACKER_MAX_ITEMS} 件`
      botTxt =
        (b.buf || []).length > 0
          ? `距离发包还剩 ${Math.max(0, iv - (b.packTimer || 0)).toFixed(1)}s · 满16件堵塞等待到时`
          : '缓存为空 · 等待来料后开始计时'
    } else {
      const tc = b.packTargetCount ?? PACKER_DEFAULT_COUNT
      topTxt = `模式：定量发包 (${tc}件/包) · 当前缓存 ${(b.buf || []).length}/${tc} 件`
      botTxt = `凑齐 ${tc} 件后打包向 ${DIR_ARROWS[b.dir]} 输出`
    }
  } else if (b.type === 'bottler') {
    const isEmpty = b.mode === 'empty'
    const fMap = ensureFluidsMap(b)
    const fTot = getFluidTotal(fMap)
    const fKind = fTot > 0.005 ? getFluidMapKind(fMap) : null
    const amtStr = fKind === 'gas' ? `${Math.round(fTot)}SL` : `${fTot.toFixed(1)}L`
    topTxt = isEmpty
      ? `模式：卸罐 (罐→管道) · 内部缓存 ${fTot > 0.005 ? amtStr : '空'}`
      : `模式：灌装 (管道→罐) · 内部缓存 ${fTot > 0.005 ? amtStr : '空'} (每罐 10L液 / 100SL气)`
    botTxt = isEmpty
      ? `三面接入流体罐，向 ${DIR_ARROWS[b.dir]} 管道排液/排气`
      : `三面吸入管道流体，向 ${DIR_ARROWS[b.dir]} 传送带输出流体罐`
  } else if (isBeltType(b.type) || b.type === 'splitter' || b.type === 'merger') {
    const held =
      b.type === 'merger'
        ? ['L', 'C', 'R']
            .map((s) => (b.inSlots[s] ? evalSolidEntity(b.inSlots[s]).fullName : null))
            .filter(Boolean)
            .join(' / ')
        : b.item
          ? `${evalSolidEntity(b.item).fullName} (${Math.round(b.item.temp ?? AMBIENT_TEMP)}°C)`
          : '空载'
    topTxt = `当前承载货物：${held || '空载'}`
    botTxt =
      b.type === 'insulated_belt'
        ? `输送方向：${DIR_ARROWS[b.dir]} · 隔热隧道（隔绝外界热交换）`
        : `输送方向：${DIR_ARROWS[b.dir]}`
  } else if (b.type === 'miner') {
    const ore = getOre(game, gx, gy)
    topTxt = ore ? `正在开采：${ITEMS[ore].name}` : '未置于矿脉上'
    botTxt = b.outputItem
      ? `待输出：${ITEMS[b.outputItem]?.name}`
      : `开采进度 ${Math.round((b.progress || 0) * 100)}%`
  } else if (b.type === 'pump' || b.type === 'intake') {
    if (b.type === 'pump') {
      topTxt = '叶轮抽水：水 (H₂O)'
      botTxt = b.powered ? '供电正常 · 持续加压输出' : '未供电 · 待机'
    } else {
      const tRpmO = Math.round(
        typeof b.targetRpm === 'number' ? b.targetRpm : (b.speedMult || 1) * INTAKE_BASE_RPM,
      )
      const aRpmO = Math.round(b.actualRpm || 0)
      topTxt = `实际转速 ${aRpmO} / ${tRpmO} RPM · 进风 ${(b.lastFlowSLs || 0).toFixed(0)} SL/s`
      botTxt = b.blowingEnv
        ? '环境鼓风扩散中（风速决定周围散热效率）'
        : b.powered
          ? '向出口管路供氧 (O₂)'
          : '未供电 · 待机'
    }
  } else {
    topTxt = `运行状态：${b.stateTag || (active ? '运转中' : '待机')}`
    botTxt =
      b.type === 'steam_trap'
        ? `排水速率 ${(b.lastDrainLS || 0).toFixed(1)} L/s`
        : b.type === 'vent'
          ? `排气速率 ${(b.ventRate || 0).toFixed(1)} SL/s`
          : ''
  }
  ctx.fillText(topTxt, cx, 24, W - 20)
  if (botTxt) {
    ctx.fillStyle = '#93a4c3'
    ctx.font = '600 10.5px sans-serif'
    ctx.fillText(botTxt, cx, H - 18, W - 20)
  }
  setFooter(
    `<strong>模式：</strong>${b.stateTag || (active ? '运转中' : '待机')}`,
    active ? '运行正常' : '空闲',
    b.genKW ? `+${formatPower(Math.round(b.genKW))}` : '',
  )
}
