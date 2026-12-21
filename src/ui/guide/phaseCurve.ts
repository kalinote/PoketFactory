import { P_ATM_BAR } from '@/data/balance'
import { getSubstancePhasePoints } from '@/simulation/chemistry/phase'
import { getFluidPhasePoints } from '@/simulation/fluid/properties'

interface PhaseProperties {
  sublimes?: boolean
  sublimeC?: number
  decompC?: number
  critTempC?: number
  critPressBar?: number
}
function fmtTempVal(v: number | null | undefined) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)) + '°C'
}

export function renderPhaseCurveSvg(kind: 'fluid' | 'solid', key: string, def: PhaseProperties) {
  const pressures = []
  for (let p = 0; p <= 80; p += 5) pressures.push(p)
  const meltPts = []
  const boilPts = []
  const allTemps = []

  for (const p of pressures) {
    const pts = kind === 'fluid' ? getFluidPhasePoints(key, p) : getSubstancePhasePoints(key, p)
    if (typeof pts.meltC === 'number' && Number.isFinite(pts.meltC)) {
      meltPts.push({ p, t: pts.meltC })
      allTemps.push(pts.meltC)
    }
    if (typeof pts.boilC === 'number' && Number.isFinite(pts.boilC)) {
      // For CO2, boiling curve only exists between triple point (~4.17 bar gauge) and critical point (~72.8 bar gauge)
      if (key === 'co2') {
        const pAbs = P_ATM_BAR + p
        if (pAbs >= 5.18 && pAbs <= 73.8) {
          boilPts.push({ p, t: pts.boilC })
          allTemps.push(pts.boilC)
        }
      } else {
        boilPts.push({ p, t: pts.boilC })
        allTemps.push(pts.boilC)
      }
    }
  }

  const { sublimeC, decompC } = def
  const hasSublime = def.sublimes && typeof sublimeC === 'number'
  const hasDecomp = typeof decompC === 'number'
  if (hasSublime) allTemps.push(sublimeC)
  if (hasDecomp) allTemps.push(decompC)
  if (typeof def.critTempC === 'number') allTemps.push(def.critTempC)

  if (allTemps.length === 0) return ''

  let tMin = Math.min(...allTemps)
  let tMax = Math.max(...allTemps)
  const span = Math.max(20, tMax - tMin)
  tMin -= span * 0.14
  tMax += span * 0.14

  const W = 340,
    H = 132
  const padL = 44,
    padR = 14,
    padT = 10,
    padB = 24
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const xOf = (p: number) => padL + (p / 80) * plotW
  const yOf = (t: number) => padT + (1 - (t - tMin) / Math.max(1e-5, tMax - tMin)) * plotH

  const pathFrom = (arr: { p: number; t: number }[]) =>
    arr.map((pt, i) => `${i === 0 ? 'M' : 'L'}${xOf(pt.p).toFixed(1)},${yOf(pt.t).toFixed(1)}`).join(' ')

  const yTicks = [0, 0.5, 1].map((f) => tMin + f * (tMax - tMin))
  const xTicks = [0, 10, 40, 80]

  let svgInner = ''
  // Gridlines & Y labels
  for (const tv of yTicks) {
    const yy = yOf(tv).toFixed(1)
    svgInner += `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="#1e293b" stroke-width="1" />`
    svgInner += `<text x="${padL - 4}" y="${Number(yy) + 3}" text-anchor="end" fill="#64748b" font-size="9" font-family="ui-monospace,monospace">${Math.round(tv)}°</text>`
  }
  // X labels
  for (const pv of xTicks) {
    const xx = xOf(pv).toFixed(1)
    svgInner += `<line x1="${xx}" y1="${padT}" x2="${xx}" y2="${H - padB}" stroke="#1e293b" stroke-width="1" stroke-dasharray="${pv === 10 ? '2,2' : 'none'}" />`
    svgInner += `<text x="${xx}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="9" font-family="ui-monospace,monospace">${pv}bar</text>`
  }
  // Axes
  svgInner += `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="#334155" stroke-width="1.2" />`
  svgInner += `<line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="#334155" stroke-width="1.2" />`

  // Melt curve
  if (meltPts.length >= 2) {
    svgInner += `<path d="${pathFrom(meltPts)}" fill="none" stroke="#f59e0b" stroke-width="2" />`
    for (const pv of xTicks) {
      const found = meltPts.find((pt) => pt.p === pv)
      if (found)
        svgInner += `<circle cx="${xOf(found.p).toFixed(1)}" cy="${yOf(found.t).toFixed(1)}" r="2.6" fill="#fbbf24" />`
    }
  }
  // Boil curve
  if (boilPts.length >= 2) {
    svgInner += `<path d="${pathFrom(boilPts)}" fill="none" stroke="#38bdf8" stroke-width="2" />`
    for (const pv of [0, 10, 40, 70, 80]) {
      const found = boilPts.find((pt) => pt.p === pv)
      if (found)
        svgInner += `<circle cx="${xOf(found.p).toFixed(1)}" cy="${yOf(found.t).toFixed(1)}" r="2.6" fill="#7dd3fc" />`
    }
  }
  // Sublimation / Decomposition horizontal dashed line
  if (hasSublime) {
    const yy = yOf(sublimeC).toFixed(1)
    svgInner += `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="#c084fc" stroke-width="1.6" stroke-dasharray="4,3" />`
  }
  if (hasDecomp) {
    const yy = yOf(decompC).toFixed(1)
    svgInner += `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="#f43f5e" stroke-width="1.4" stroke-dasharray="4,3" />`
  }
  // Critical point dot
  if (typeof def.critTempC === 'number' && typeof def.critPressBar === 'number') {
    const cpGauge = Math.max(0, Math.min(80, def.critPressBar - P_ATM_BAR))
    const cx = xOf(cpGauge).toFixed(1)
    const cy = yOf(def.critTempC).toFixed(1)
    svgInner += `<circle cx="${cx}" cy="${cy}" r="3.5" fill="#c084fc" stroke="#f5d0fe" stroke-width="1.2" />`
  }

  // Exact pressure readout table (0 / 10 / 40 / 80 bar)
  const tableRows = xTicks.map((pv) => {
    const pts = kind === 'fluid' ? getFluidPhasePoints(key, pv) : getSubstancePhasePoints(key, pv)
    let boilStr = fmtTempVal(pts.boilC)
    if (key === 'co2') {
      const pAbs = P_ATM_BAR + pv
      if (pAbs < 5.18) boilStr = '-78.5°C(升华)'
      else if (pAbs > 73.8) boilStr = '超临界'
    }
    const meltStr = hasSublime ? '升华' : fmtTempVal(pts.meltC)
    return { p: pv, meltStr, boilStr }
  })

  const legendItems = []
  if (meltPts.length >= 2) legendItems.push('<span style="color:#fbbf24;">━ 熔点 Tₘ</span>')
  if (boilPts.length >= 2) legendItems.push('<span style="color:#38bdf8;">━ 沸点 T_b</span>')
  if (hasSublime) legendItems.push('<span style="color:#c084fc;">╌ 升华</span>')
  if (hasDecomp) legendItems.push('<span style="color:#fb7185;">╌ 热分解</span>')
  if (typeof def.critTempC === 'number') legendItems.push('<span style="color:#c084fc;">● 临界点</span>')

  return `
          <div class="phase-chart-box">
            <div class="phase-chart-head">
              <span style="font-weight:700;color:#cbd5e1;">📈 压力-相变温度曲线 (0~80 bar 表压)</span>
              <div class="phase-legend">${legendItems.join('')}</div>
            </div>
            <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">${svgInner}</svg>
            <table class="phase-table">
              <thead>
                <tr><th>表压</th>${tableRows.map((r) => `<th>${r.p} bar</th>`).join('')}</tr>
              </thead>
              <tbody>
                <tr><td style="color:#fbbf24;font-weight:700;">熔点</td>${tableRows.map((r) => `<td>${r.meltStr}</td>`).join('')}</tr>
                <tr><td style="color:#38bdf8;font-weight:700;">沸点</td>${tableRows.map((r) => `<td>${r.boilStr}</td>`).join('')}</tr>
              </tbody>
            </table>
          </div>
        `
}
