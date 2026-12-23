import { game } from '@/app/session'
import { COLS, DX, DY } from '@/data/balance'
import { MIX_STEP } from '@/data/atmosphere'
import { DIRECTIONS } from '@/core/directions'
import { airId as airIndex, column } from '@/simulation/environment/air'
import { airField, fieldColor, flowVector, probeAt, type View } from '@/ui/air-field'
import { ui } from '@/ui/state'
import { ctx } from './surface'
import { cam } from './camera'
import { advanceTrace, startTrace, type Trace } from './flow-traces'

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

// Large wind fields need fewer symbols than a single blower's local plume.
const DENSE_FLOW_CELLS = 180
const traces: (Trace | undefined)[] = []
let lastView: View | undefined
let lastLayer = 0

function drawTraces(
  v: View,
  field: ReturnType<typeof airField>,
  dt: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  if (v !== lastView || v.layer !== lastLayer) traces.length = 0
  lastView = v
  lastLayer = v.layer
  const size = ui.tileSize,
    px = 1 / cam.zoom
  const offset = airIndex(game, 0, 0, v.layer)
  const streaks = new Path2D(),
    heads = new Path2D()
  const generation = Math.round(game.world.atmosphere.clock / MIX_STEP)
  const speeds = field.values
  const stride = (field.flowing ?? 0) < DENSE_FLOW_CELLS ? 1 : size < 20 * px ? 5 : size < 44 * px ? 2 : 1
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if ((x + 3 * y) % stride) continue
      const id = y * COLS + x
      if ((speeds[id] ?? 0) < 0.1) {
        traces[id] = undefined
        continue
      }
      const t = (traces[id] ??= startTrace(id, generation))
      if (!advanceTrace(game, t, speeds, offset, dt)) {
        traces[id] = undefined
        continue
      }
      const fade = Math.min(1, t.life / 0.24)
      const dx = (t.x - t.tailX) * size * fade,
        dy = (t.y - t.tailY) * size * fade
      const hx = t.x * size,
        hy = t.y * size
      streaks.moveTo(hx - dx, hy - dy)
      streaks.lineTo(hx, hy)
      heads.moveTo(hx - dx * 0.23, hy - dy * 0.23)
      heads.lineTo(hx, hy)
    }
  }
  ctx.lineWidth = 3.2 * px
  ctx.strokeStyle = 'rgba(4, 29, 38, 0.32)'
  ctx.stroke(streaks)
  ctx.lineWidth = 1.4 * px
  ctx.strokeStyle = '#87ece7b8'
  ctx.stroke(streaks)
  ctx.lineWidth = 2.2 * px
  ctx.strokeStyle = '#f2ffff'
  ctx.stroke(heads)
}

export function drawAirOverlay(v: View, x0: number, y0: number, x1: number, y1: number, visualDt: number) {
  const size = ui.tileSize,
    px = 1 / cam.zoom
  const field = airField(v)
  const offset = airIndex(game, 0, 0, v.layer)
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
      const space = column(game, id + offset)
      if (space.room) {
        ctx.strokeStyle = space.opening ? '#87e7e0' : '#ffbb63'
        ctx.lineWidth = 2 * px
        for (const d of DIRECTIONS) {
          if (column(game, id + offset + DX[d] + COLS * DY[d]).room === space.room) continue
          ctx.beginPath()
          ctx.moveTo(left + (d === 1 ? size : 0), top + (d === 2 ? size : 0))
          ctx.lineTo(left + (d === 3 ? 0 : size), top + (d === 0 ? 0 : size))
          ctx.stroke()
        }
      }
    }
  const focus = probeAt(v)
  const animate = v.mode === 'flow' && ui.airMotion && !game.runtime.paused
  if (animate && field.flowing) drawTraces(v, field, visualDt * game.runtime.speedMult, x0, y0, x1, y1)
  else traces.length = 0
  const dense = animate && (field.flowing ?? 0) >= DENSE_FLOW_CELLS
  const spacing = dense ? Math.max(3, Math.ceil((105 * px) / size)) : size > 18 * px ? 1 : 2
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const id = y * COLS + x
      const left = x * size,
        top = y * size
      const airId = id + offset
      if (
        v.mode === 'flow' &&
        ((focus.x === x && focus.y === y) || (x % spacing === 0 && y % spacing === 0))
      ) {
        const f = flowVector(airId)
        const rise = (game.world.atmosphere.flows.get(airId)?.rise ?? 0) / MIX_STEP
        if (Math.abs(rise) > 0.1 && size >= 18 * px) {
          const up = rise > 0
          const cx = left + size * 0.24
          const cy = top + size * 0.28
          const r = Math.min(size * 0.225, 9 * px)
          ctx.beginPath()
          ctx.arc(cx, cy, r, 0, 2 * Math.PI)
          ctx.fillStyle = up ? '#106960' : '#98541e'
          ctx.fill()
          ctx.lineWidth = 1.3 * px
          ctx.strokeStyle = up ? '#95ffed' : '#ffd299'
          ctx.stroke()
          const shift = animate ? Math.sin(game.runtime.beltAnimTime * 7) * r * 0.16 : 0
          arrow(cx, cy + shift, 0, up ? -1 : 1, r * 0.59)
        }
        if (f.speed >= 0.1)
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
