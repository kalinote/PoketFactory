import { DIRECTIONS } from '@/core/directions'
import { formatPower } from '@/core/format'
import type { Building } from '@/core/types/building'
import { AMBIENT_TEMP } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { ELECTROCHEM_SYSTEMS } from '@/data/reactions'
import { getFluidTotal, getPrimaryFluidKey } from '@/simulation/fluid/properties'

import { type ObservationFrame } from './callout'

export function drawCellView(b: Building<'cell'>, { ctx, W, H, t, setFooter }: ObservationFrame) {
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
  const anType = anCnt > 0 ? b.anode[0]?.type : null
  const caType = caCnt > 0 ? b.cathode[0]?.type : null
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
  ctx.fillText(`负极(-) ${anType ? (ITEMS[anType]?.name ?? anType) + '×' + anCnt : '空'}`, tx + 44, topY + 13)
  ctx.fillText(
    `正极(+) ${caType ? (ITEMS[caType]?.name ?? caType) + '×' + caCnt : '空'}`,
    tx + tw - 44,
    topY + 13,
  )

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
    for (const i of DIRECTIONS) {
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
}
