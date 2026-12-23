import { game } from '@/app/session'
import { COLS, DX, DY } from '@/data/balance'
import { UPPER_AIR } from '@/data/atmosphere'
import { DIRECTIONS } from '@/core/directions'
import { column } from '@/simulation/environment/air'
import { airField, fieldColor, flowVector, probeAt, type View } from '@/ui/air-field'
import { ui } from '@/ui/state'
import { ctx } from './surface'
import { cam } from './camera'

function arrow(cx: number, cy: number, dx: number, dy: number, length: number) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(Math.atan2(dy, dx))
  ctx.beginPath()
  ctx.moveTo(-length, 0)
  ctx.lineTo(length, 0)
  ctx.moveTo(length * 0.37, -length * 0.48)
  ctx.lineTo(length, 0)
  ctx.lineTo(length * 0.37, length * 0.48)
  ctx.strokeStyle = '#112022'
  ctx.lineWidth = 4 / cam.zoom
  ctx.stroke()
  ctx.strokeStyle = '#e9ffff'
  ctx.lineWidth = 1.8 / cam.zoom
  ctx.stroke()
  ctx.restore()
}

export function drawAirOverlay(v: View, x0: number, y0: number, x1: number, y1: number) {
  const size = ui.tileSize,
    px = 1 / cam.zoom
  const field = airField(v)
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const id = y * COLS + x
      const left = x * size,
        top = y * size
      ctx.fillStyle = fieldColor(field, id)
      ctx.fillRect(left, top, size + 0.1, size + 0.1)
      const space = column(game, id)
      if (space.room) {
        ctx.strokeStyle = space.opening ? '#87e7e0' : '#ffbb63'
        ctx.lineWidth = 2 * px
        for (const d of DIRECTIONS) {
          if (column(game, id + DX[d] + COLS * DY[d]).room === space.room) continue
          ctx.beginPath()
          ctx.moveTo(left + (d === 1 ? size : 0), top + (d === 2 ? size : 0))
          ctx.lineTo(left + (d === 3 ? 0 : size), top + (d === 0 ? 0 : size))
          ctx.stroke()
        }
      }
      const airId = id + (v.layer ? UPPER_AIR : 0)
      if (v.mode === 'flow' && (size > 18 * px || (x % 2 === 0 && y % 2 === 0))) {
        const f = flowVector(airId)
        if (f.speed > 0.1)
          arrow(
            left + size / 2,
            top + size / 2,
            f.x,
            f.y,
            size * (0.19 + 0.2 * Math.sqrt(f.speed / field.max)),
          )
      }
      const source = game.world.atmosphere.events.get(airId)
      if (source && size >= 14 * px) {
        ctx.beginPath()
        ctx.arc(left + size * 0.78, top + size * 0.22, 3.5 * px, 0, Math.PI * 2)
        ctx.fillStyle =
          source.action === '排气' ? '#ffc363' : source.action === '取气' ? '#87e7e0' : '#ff846e'
        ctx.fill()
        ctx.strokeStyle = '#102125'
        ctx.lineWidth = 1.5 * px
        ctx.stroke()
      }
    }
  const focus = probeAt(v)
  const x = focus.x * size,
    y = focus.y * size
  ctx.strokeStyle = '#06161d'
  ctx.lineWidth = 5 * px
  ctx.strokeRect(x, y, size, size)
  ctx.strokeStyle = v.pinned ? '#ffda86' : '#ecffff'
  ctx.lineWidth = 2.2 * px
  ctx.strokeRect(x, y, size, size)
  ctx.restore()
}
