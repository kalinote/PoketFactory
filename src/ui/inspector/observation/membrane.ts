import { describeBlend } from '@/buildings/ports'
import { rotate } from '@/core/directions'
import type { Building } from '@/core/types/building'
import { films, moduleLimits } from '@/data/membranes'
import { getFluidTotal } from '@/simulation/fluid/properties'
import type { ObservationFrame } from './callout'

// The cross-section is relative to the film. Labels rotate with the actual ports.
export function drawMembraneView(b: Building<'membrane'>, { ctx, W, H, t, setFooter }: ObservationFrame) {
  const sides = ['北', '东', '南', '西']
  const x = Math.round(W * 0.31),
    y = H / 2
  const line = (y1: number, y2: number, color: string, flowing: boolean) => {
    ctx.beginPath()
    ctx.moveTo(20, y1)
    ctx.lineTo(x, y1)
    ctx.lineTo(x + 26, y2)
    ctx.lineTo(W - 20, y2)
    ctx.lineWidth = 13
    ctx.strokeStyle = '#304453'
    ctx.stroke()
    if (!flowing) return
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = 4
    ctx.setLineDash([4, 14])
    ctx.lineDashOffset = -t * 46
    ctx.stroke()
    ctx.restore()
  }
  ctx.save()
  ctx.lineCap = 'round'
  ctx.font = '700 12px sans-serif'
  for (const pass of [true, false]) {
    const mix = pass ? b.permeate : b.residue
    const side = pass ? b.dir : rotate(b.dir)
    const name = pass ? '渗透' : '滞留'
    const row = y + (pass ? -1 : 1) * H * 0.21
    const n = getFluidTotal(mix)
    const fill = Math.min(1, n / moduleLimits.holdup)
    const color = fill > 0.95 ? '#ff785e' : pass ? '#62dcde' : '#ffbc75'
    line(y, row, color, !!b.flux && n > 0)
    ctx.fillStyle = color
    ctx.textAlign = 'left'
    ctx.fillText(sides[side] + ' · ' + name + '气', x + 31, row - 16)
    ctx.textAlign = 'right'
    ctx.fillText(n.toFixed(1) + ' / ' + moduleLimits.holdup + ' SL', W - 14, row - 16)
    ctx.fillStyle = '#17242f'
    ctx.fillRect(x + 30, row + 12, W - x - 46, 4)
    ctx.fillStyle = color
    ctx.fillRect(x + 30, row + 12, (W - x - 46) * fill, 4)
    ctx.textAlign = 'left'
    ctx.fillStyle = '#dde9ee'
    ctx.font = '600 11px sans-serif'
    ctx.fillText(describeBlend(mix) || '暂无存气', x + 30, row + 34, W - x - 43)
    ctx.font = '700 12px sans-serif'
  }
  ctx.fillStyle = '#cde2ec'
  ctx.textAlign = 'center'
  ctx.fillText(sides[rotate(b.dir, 2)] + ' · 进气', x / 2, y - 18)
  ctx.fillText(films[b.film], x / 2, y + 30, x - 12)
  ctx.fillStyle = '#131e28'
  ctx.fillRect(x - 10, y - 31, 20, 62)
  ctx.fillStyle = '#80c8c6'
  for (let j = -24; j <= 24; j += 6) ctx.fillRect(x - 6, y + j, 12, 3)
  ctx.restore()
  setFooter(b.stateTag, '膜面积 ×' + b.area, '背压 ' + (b.backBar ?? 0).toFixed(2) + ' bar')
}
