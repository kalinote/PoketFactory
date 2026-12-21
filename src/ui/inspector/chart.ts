import { game } from '@/app/session'
import { sfxRotate } from '@/audio/effects'
import { requiredAt } from '@/core/collections'
import { captureBuildingSnapshot, resolveStatsTarget } from '@/simulation/telemetry'
import { canvasContext, element } from '@/ui/dom'
import {
  getComparisonBarsForMetric,
  getPieSlicesForMetric,
  getStatsMetricsForBuilding,
} from '@/ui/inspector/metrics'
import { ui } from '@/ui/state'
import { getBuildingAt } from '@/world/grid'

let sampleRange = 60
let cursor: number | null = null

export function renderBuildingStatsChart(rebuildPills = false) {
  const pane = element('inspStatsPane')
  if (!pane || !pane.classList.contains('show') || !ui.selectedCell) return
  const rawB = getBuildingAt(game, ui.selectedCell.x, ui.selectedCell.y)
  if (!rawB) return
  const target = resolveStatsTarget(game, rawB, ui.selectedCell.x, ui.selectedCell.y)
  if (!target || !target.b) return
  const { b, x, y } = target

  const metrics = getStatsMetricsForBuilding(b)
  const curKey = `${x},${y},${b.type}`
  if (curKey !== ui.statsLastBKey || !metrics.some((m) => m.id === ui.statsActiveMetric)) {
    ui.statsLastBKey = curKey
    ui.statsActiveMetric = metrics[0].id
    rebuildPills = true
  }
  const chartIcon = {
    line: 'M2 12L6 6L10 9L14 3',
    pie: 'M7 2A6 6 0 1 0 14 9H7Z M10 2V6H14Q13 3 10 2Z',
    bar: 'M3 14V8 M8 14V2 M13 14V5',
  }

  const pillsEl = element('statsMetricPills')
  if (pillsEl && (rebuildPills || pillsEl.children.length !== metrics.length)) {
    cursor = null
    pillsEl.innerHTML = ''
    for (const m of metrics) {
      const btn = document.createElement('button')
      btn.className = 'stats-pill' + (m.id === ui.statsActiveMetric ? ' active' : '')
      btn.innerHTML = `<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="${chartIcon[m.chart]}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /></svg>${m.label}`
      btn.addEventListener('click', () => {
        ui.statsActiveMetric = m.id
        sfxRotate()
        cursor = null
        btn.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        renderBuildingStatsChart(false)
      })
      pillsEl.appendChild(btn)
    }
  } else if (pillsEl) {
    Array.from(pillsEl.children).forEach((el, idx) => {
      el.classList.toggle('active', metrics[idx]?.id === ui.statsActiveMetric)
    })
  }

  const metric = metrics.find((m) => m.id === ui.statsActiveMetric) || metrics[0]
  const canvas = element('inspStatsCanvas', 'canvas')
  const footer = element('inspStatsFooter')
  if (!canvas) return

  const range = element('statsRange')
  range.hidden = metric.chart !== 'line'
  range.querySelectorAll('button').forEach((btn) => {
    const seconds = Number(btn.dataset.seconds)
    btn.setAttribute('aria-pressed', String(sampleRange === seconds))
    btn.onclick = () => {
      sampleRange = seconds
      cursor = null
      renderBuildingStatsChart()
    }
  })
  canvas.onpointerdown = canvas.onpointermove = canvas.onpointerleave = canvas.onpointercancel = null
  const rect = canvas.getBoundingClientRect()
  const W = Math.max(280, Math.round(rect.width || 380))
  const H = Math.max(190, Math.round(rect.height || 214))
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
  }
  const ctx = canvasContext(canvas)
  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, W, H)

  // Header title + semantic chart type tag
  ctx.fillStyle = '#cbd5e1'
  ctx.font = '700 11px sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(`${metric.label}${metric.unit ? ` (${metric.unit})` : ''}`, 10, 14, W * 0.47)
  const samples = b._hist?.length ? b._hist : [captureBuildingSnapshot(game, b)]
  const hist = metric.chart === 'line' ? samples.slice(-sampleRange) : samples
  const fmtVal = (v: number) => {
    if (v === null || v === undefined || Number.isNaN(v)) return '0'
    if (Math.abs(v) >= 100) return String(Math.round(v))
    if (Math.abs(v) >= 10) return (+v.toFixed(1)).toString()
    return (+v.toFixed(2)).toString()
  }

  // 1. Pie Chart (for composition / share metrics)
  if (metric.chart === 'pie') {
    ctx.fillStyle = '#94a3b8'
    ctx.font = '600 10px sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText('占比', W - 10, 14)

    const { slices, unit, sub, centerOverride } = getPieSlicesForMetric(metric, b, hist)
    const total = slices.reduce((s, it) => s + Math.max(0, it.value), 0)
    if (total <= 1e-6 || slices.length === 0) {
      ctx.fillStyle = '#64748b'
      ctx.font = '600 12px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('当前暂无占比数据', W / 2, H / 2)
      if (footer) footer.innerHTML = `<span>暂无数据</span><span>每秒更新 · ${hist.length}s</span>`
    } else {
      const cx = Math.round(Math.min(W * 0.3, 106))
      const cy = Math.round(H * 0.54)
      const outerR = Math.min(68, Math.round(Math.min(cx - 14, H * 0.38)))
      const innerR = Math.round(outerR * 0.54)

      let ang = -Math.PI / 2
      for (const sl of slices) {
        const frac = Math.max(0, sl.value) / total
        const sweep = frac * Math.PI * 2
        ctx.beginPath()
        ctx.moveTo(cx, cy)
        ctx.arc(cx, cy, outerR, ang, ang + sweep)
        ctx.closePath()
        ctx.fillStyle = sl.color
        ctx.fill()
        ctx.strokeStyle = 'rgba(9, 15, 28, 0.85)'
        ctx.lineWidth = 1.5
        ctx.stroke()
        ang += sweep
      }
      ctx.beginPath()
      ctx.arc(cx, cy, innerR, 0, Math.PI * 2)
      ctx.fillStyle = '#0b1220'
      ctx.fill()
      ctx.fillStyle = '#f8fafc'
      ctx.font = '700 12px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(centerOverride || fmtVal(total), cx, cy - 5)
      ctx.fillStyle = '#94a3b8'
      ctx.font = '600 9.5px sans-serif'
      ctx.fillText(sub || unit || '总计', cx, cy + 9)

      const lx = cx + outerR + 18
      const maxRows = Math.min(slices.length, 6)
      const rowH = Math.min(24, Math.floor((H - 36) / Math.max(1, maxRows)))
      let ly = Math.max(30, cy - (maxRows * rowH) / 2 + rowH / 2)
      ctx.textAlign = 'left'
      for (let i = 0; i < maxRows; i++) {
        const sl = requiredAt(slices, i)
        const pct = ((sl.value / total) * 100).toFixed(1)
        ctx.fillStyle = sl.color
        ctx.fillRect(lx, ly - 5, 9, 9)
        ctx.fillStyle = '#e2e8f0'
        ctx.font = '600 11px sans-serif'
        ctx.fillText(`${sl.label}  ${fmtVal(sl.value)}${sl.unit || ''} (${pct}%)`, lx + 14, ly, W - lx - 20)
        ly += rowH
      }
      if (footer) {
        footer.innerHTML = `<span>共 <strong>${slices.length}</strong> 项 · 总计 <strong>${fmtVal(total)}${slices[0]?.unit || unit || ''}</strong></span><span>每秒更新 · ${hist.length}s</span>`
      }
    }
    ctx.restore()
    return
  }

  // 2. Bar Chart (for multi-item comparison metrics)
  if (metric.chart === 'bar') {
    ctx.fillStyle = '#94a3b8'
    ctx.font = '600 10px sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText('对比', W - 10, 14)

    const bars = getComparisonBarsForMetric(metric, b)
    if (bars.length === 0) {
      ctx.fillStyle = '#64748b'
      ctx.font = '600 12px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('当前暂无对比数据', W / 2, H / 2)
      if (footer) footer.innerHTML = `<span>暂无数据</span><span>每秒更新 · ${hist.length}s</span>`
    } else {
      const padL = 44,
        padR = 14,
        padT = 30,
        padB = 28
      const cw = W - padL - padR,
        ch = H - padT - padB
      const maxV = Math.max(1e-3, ...bars.map((it) => it.value)) * 1.18
      ctx.lineWidth = 1
      for (let g = 0; g <= 3; g++) {
        const gy = padT + (ch * g) / 3
        ctx.strokeStyle = g === 3 ? 'rgba(148, 163, 184, 0.35)' : 'rgba(148, 163, 184, 0.13)'
        ctx.beginPath()
        ctx.moveTo(padL, gy)
        ctx.lineTo(W - padR, gy)
        ctx.stroke()
        ctx.fillStyle = '#94a3b8'
        ctx.font = '600 9.5px sans-serif'
        ctx.textAlign = 'right'
        ctx.fillText(fmtVal(maxV * (1 - g / 3)), padL - 5, gy)
      }
      const show = bars.slice(0, 8)
      const stepX = cw / show.length
      const bw = Math.min(40, Math.max(14, Math.floor(stepX * 0.56)))
      show.forEach((it, idx) => {
        const cx = padL + stepX * (idx + 0.5)
        const bh = Math.max(2, (it.value / maxV) * ch)
        const by = padT + ch - bh
        const gr = ctx.createLinearGradient(0, by, 0, padT + ch)
        gr.addColorStop(0, it.color)
        gr.addColorStop(1, it.color + '44')
        ctx.fillStyle = gr
        ctx.fillRect(cx - bw / 2, by, bw, bh)
        ctx.fillStyle = '#f8fafc'
        ctx.font = '700 10px sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText(`${fmtVal(it.value)}${it.unit || ''}`, cx, Math.max(padT + 6, by - 7), stepX - 2)
        ctx.fillStyle = '#94a3b8'
        ctx.font = '600 10px sans-serif'
        ctx.fillText(it.label.slice(0, 5), cx, H - 11, stepX - 2)
      })
      const peak = show.reduce((best, it) => (it.value > best.value ? it : best))
      if (footer) {
        footer.innerHTML = `<span>最高项：<strong>${peak.label} ${fmtVal(peak.value)}${peak.unit || ''}</strong></span><span>每秒更新 · ${hist.length}s</span>`
      }
    }
    ctx.restore()
    return
  }

  // 3. Line Chart (for continuous time-series metrics: temperature, pressure, power, flow, level, etc.)
  const vals = hist.map((h) => h[metric.id] ?? 0)
  const minV = Math.min(...vals)
  const maxV = Math.max(...vals)
  const avgV = vals.reduce((s, v) => s + v, 0) / Math.max(1, vals.length)

  const padL = 44,
    padR = 14,
    padT = 28,
    padB = 24
  const cw = W - padL - padR,
    ch = H - padT - padB
  let yMin = metric.id === 'eff' ? 0 : Math.min(0, minV)
  let yMax = metric.id === 'eff' ? Math.max(100, maxV) : Math.max(maxV * 1.12, yMin + 1)
  if (metric.id === 't' && minV >= 0) {
    yMin = 0
    yMax = Math.max(100, Math.ceil((maxV * 1.15) / 50) * 50)
  } else if (metric.id === 'p') {
    yMin = 0
    yMax = Math.max(2, Math.ceil(maxV * 1.15))
  } else if (metric.id === 'rpm') {
    yMin = 0
    yMax = Math.max(1200, Math.ceil((maxV * 1.15) / 400) * 400)
  }
  const ySpan = Math.max(1e-4, yMax - yMin)

  ctx.lineWidth = 1
  for (let g = 0; g <= 4; g++) {
    const gy = padT + (ch * g) / 4
    ctx.strokeStyle = g === 4 ? 'rgba(148, 163, 184, 0.35)' : 'rgba(148, 163, 184, 0.13)'
    ctx.beginPath()
    ctx.moveTo(padL, gy)
    ctx.lineTo(W - padR, gy)
    ctx.stroke()
    ctx.fillStyle = '#94a3b8'
    ctx.font = '600 9.5px sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText(fmtVal(yMax - (ySpan * g) / 4), padL - 5, gy)
  }

  ctx.fillStyle = metric.color
  ctx.font = '700 11px sans-serif'
  ctx.textAlign = 'right'
  const n = vals.length
  const selected = cursor === null ? n - 1 : Math.round(cursor * (n - 1))
  const ago = n - 1 - selected
  ctx.fillText(
    `${ago ? ago + ' 秒前' : '当前'}  ${fmtVal(vals[selected] ?? 0)} ${metric.unit}`,
    W - padR,
    14,
    W * 0.46,
  )
  function inspect(e: PointerEvent) {
    const pos = (e.offsetX * W) / rect.width
    cursor = Math.max(0, Math.min(1, (pos - padL) / cw))
    renderBuildingStatsChart()
  }
  canvas.onpointerdown = inspect
  canvas.onpointermove = (e) => {
    if (e.pointerType === 'mouse' || e.buttons) inspect(e)
  }
  canvas.onpointerleave = canvas.onpointercancel = () => {
    cursor = null
    renderBuildingStatsChart()
  }
  const pts = vals.map((v, i) => ({
    px: padL + (n === 1 ? cw : (i / (n - 1)) * cw),
    py: padT + ch - Math.max(0, Math.min(1, (v - yMin) / ySpan)) * ch,
  }))
  ctx.beginPath()
  ctx.moveTo(requiredAt(pts, 0).px, padT + ch)
  for (const pt of pts) ctx.lineTo(pt.px, pt.py)
  ctx.lineTo(requiredAt(pts, pts.length - 1).px, padT + ch)
  ctx.closePath()
  const areaG = ctx.createLinearGradient(0, padT, 0, padT + ch)
  areaG.addColorStop(0, metric.color + '55')
  areaG.addColorStop(1, metric.color + '05')
  ctx.fillStyle = areaG
  ctx.fill()

  ctx.beginPath()
  pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.px, pt.py) : ctx.lineTo(pt.px, pt.py)))
  ctx.strokeStyle = metric.color
  ctx.lineWidth = 2
  ctx.lineJoin = 'round'
  ctx.stroke()

  const last = requiredAt(pts, selected)
  if (cursor !== null) {
    ctx.fillStyle = '#ffca7380'
    ctx.fillRect(last.px, padT, 1, ch)
  }
  ctx.beginPath()
  ctx.arc(last.px, last.py, 4, 0, Math.PI * 2)
  ctx.fillStyle = metric.color
  ctx.fill()
  ctx.strokeStyle = '#0f172a'
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = '#64748b'
  ctx.font = '600 9.5px sans-serif'
  ctx.textAlign = 'left'
  if (n > 1) ctx.fillText(`-${n - 1}s`, padL, H - 9)
  if (n >= 10) {
    ctx.textAlign = 'center'
    ctx.fillText(`-${Math.round((n - 1) / 2)}s`, padL + cw / 2, H - 9)
  }
  ctx.textAlign = 'right'
  ctx.fillText('现在', W - padR, H - 9)

  if (footer) {
    footer.innerHTML = `<span>最小 <strong>${fmtVal(minV)}</strong> · 均值 <strong>${fmtVal(avgV)}</strong> · 最大 <strong>${fmtVal(maxV)}</strong> ${metric.unit}</span><span>每秒更新 · ${n} 个采样 · 按住查看</span>`
  }
  ctx.restore()
}
