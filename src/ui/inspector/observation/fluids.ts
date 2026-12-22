import type { Building } from '@/core/types/building'
import { AMBIENT_TEMP } from '@/data/balance'
import { splitPathFor, splitStage } from '@/data/electrochem'
import { FLUIDS } from '@/data/fluids'
import {
  getFluidCap,
  getFluidMapKind,
  getFluidTotal,
  getGasCapSL,
  getMaxBarForType,
  getPrimaryFluidKey,
} from '@/simulation/fluid/properties'

import { type ObservationFrame } from './callout'

export function drawPipeView(
  b: Building<'pipe' | 'hp_pipe' | 'insulated_pipe' | 'valve'>,
  { ctx, W, t, setFooter }: ObservationFrame,
) {
  const fMap = b.fluids
  const tot = getFluidTotal(fMap)
  const kind = getFluidMapKind(fMap)
  const isHP = b.type === 'hp_pipe'
  const cap = kind === 'gas' ? getGasCapSL(b.type) : getFluidCap(b.type)
  const fill = Math.min(1, tot / Math.max(1, cap))
  const pX = 20,
    pY = 66,
    pW = W - 40,
    pH = 74
  const pColor = FLUIDS[getPrimaryFluidKey(fMap) ?? '']?.color ?? '#334155'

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
          `${FLUIDS[k]?.name ?? k}(${FLUIDS[k]?.formula ?? k}) ${kind === 'gas' ? v.toFixed(0) + 'SL' : v.toFixed(1) + 'L'} (${Math.round((v / tot) * 100)}%)`,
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
    `<strong>${isHP ? '高压管' : b.type === 'insulated_pipe' ? '隔热管(散热1/18)' : b.type === 'valve' ? '管道阀' : '低压管'}：</strong>${(fill * 100).toFixed(1)}% 满`,
    `压力 ${(b.pressure || 0).toFixed(2)} bar`,
    `${(b.temp ?? AMBIENT_TEMP).toFixed(1)}°C`,
  )
}

export function drawElectrolyzerView(
  b: Building<'electrolyzer'>,
  { ctx, W, H, t, setFooter }: ObservationFrame,
) {
  const path = splitPathFor(b)
  const wL = b.waterInL || 0
  const cx = W / 2,
    topY = 26,
    botY = H - 18,
    tw = 160,
    tx = cx - tw / 2,
    th = botY - topY
  ctx.fillStyle = '#070d19'
  ctx.fillRect(tx, topY, tw, th)
  const wh = Math.max(12, Math.min(th * 0.72, (wL / splitStage.capacity) * th * 0.72))
  ctx.fillStyle = 'rgba(56,189,248,0.55)'
  ctx.fillRect(tx, botY - wh, tw, wh)
  // Two electrodes
  ctx.fillStyle = '#64748b'
  ctx.fillRect(tx + 34, topY + 18, 12, th - 32)
  ctx.fillRect(tx + tw - 46, topY + 18, 12, th - 32)
  ctx.fillStyle = '#f8fafc'
  ctx.font = '700 10px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('− ' + (path?.negative ?? '阴极'), tx + 40, topY + 12)
  ctx.fillText('+ ' + (path?.positive ?? '阳极'), tx + tw - 40, topY + 12)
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
    `<strong>槽内${path?.feedName ?? '原液'} </strong>${(wL * 1000).toFixed(0)} mL`,
    path?.reaction.equation ?? '缺少可逆反应',
    b.working ? '电解产气中' : '待机',
  )
}
