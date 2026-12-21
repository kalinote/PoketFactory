import { requiredAt } from '@/core/collections'
import type { Building } from '@/core/types/building'
import { AMBIENT_TEMP, CAST_MOLDS } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { getFluidTotal } from '@/simulation/fluid/properties'

import { type ObservationFrame } from './callout'

export function drawCasterView(b: Building<'caster'>, { ctx, W, H, t, setFooter }: ObservationFrame) {
  const mold = CAST_MOLDS.find((m) => m.id === (b.mold || 'gear')) || requiredAt(CAST_MOLDS, 0)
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
  ctx.fillText(curMat?.fullName ?? mold.name, infoX, 66, maxIW)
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
        ? (curMat.fullName ?? mold.name)
        : `存液 ${totL.toFixed(1)}L`,
    b.crafting
      ? castT > (meltLim ?? 9999)
        ? '等待冷却'
        : `${Math.round((b.progress || 0) * 100)}%`
      : b.powered
        ? '待浇注'
        : '未供电',
  )
}

export function drawAssemblerView(b: Building<'assembler'>, { ctx, W, H, t, setFooter }: ObservationFrame) {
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
  ctx.fillStyle = ITEMS[rec.id]?.color || '#38bdf8'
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
}
