import { storageItemKey } from '@/buildings/items'
import type { Building } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { STORAGE_CAP } from '@/data/balance'
import { ITEMS } from '@/data/items'

import { drawObserveCallout, type ObservationFrame } from './callout'

export function drawStorageView(b: Building<'storage'>, { ctx, W, H, setFooter }: ObservationFrame) {
  const items = b.items || []
  const counts: Amounts = {}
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
    const col = ITEMS[k]?.color || '#94a3b8'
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
}
