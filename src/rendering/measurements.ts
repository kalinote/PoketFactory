import { game } from '@/app/session'
import { formatLevel } from '@/data/structure'
import { selection, type Pin } from '@/ui/selection'
import { ui } from '@/ui/state'
import { cam } from './camera'
import { ctx } from './surface'

// Lines are an inspection overlay only. The player may switch layers
// without making covered pipes visible or changing their selection mask.
export function drawMeasurements(pins: readonly Pin[] = selection?.marks ?? []) {
  if (!pins.length) return
  const scale = cam.zoom
  const size = ui.tileSize * scale
  const pos = (p: Pin) => ({ x: (p.x + 0.5) * size, y: (p.y + 0.5) * size })
  ctx.save()
  ctx.scale(1 / scale, 1 / scale)
  if (pins.length === 2) {
    const a = pos(pins[0]!),
      b = pos(pins[1]!)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.strokeStyle = '#142433b5'
    ctx.lineWidth = 4
    ctx.stroke()
    ctx.setLineDash([6, 5])
    ctx.strokeStyle = '#f9e9ad'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.setLineDash([])
  }
  ctx.font = 'bold 12px system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  const labels: { x: number; y: number; w: number }[] = []
  for (const [i, p] of pins.entries()) {
    const { x, y } = pos(p)
    if (x + cam.x < 0 || y + cam.y < 0 || x + cam.x > ui.viewW || y + cam.y > ui.viewH) continue
    const color = p.bad ? '#ff997e' : i ? '#8ff3dd' : '#ffcf7e'
    const radius = Math.max(10, Math.min(27, size * 0.42))
    ctx.lineWidth = 3
    ctx.strokeStyle = color
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.stroke()
    const name = (p.z === game.world.level ? '' : formatLevel(p.z) + ' · ') + p.label
    const w = Math.min(ui.viewW - 20, ctx.measureText(name).width + 15)
    const left = Math.max(6 - cam.x, Math.min(ui.viewW - 6 - cam.x - w, x - w / 2))
    const upper = y - radius - 27,
      lower = y + radius + 6
    const options = [upper, lower, upper - 25, lower + 25, upper - 50, lower + 50]
    const top =
      options.find(
        (py) =>
          py + cam.y >= 64 &&
          py + cam.y < ui.viewH - 24 &&
          !labels.some((a) => Math.abs(py - a.y) < 25 && a.x + a.w + 2 > left && left + w + 2 > a.x),
      ) ?? upper
    labels.push({ x: left, y: top, w })
    ctx.fillStyle = '#10202bee'
    ctx.fillRect(left, top, w, 23)
    ctx.fillStyle = color
    ctx.fillText(name, left + w / 2, top + 11.5, w - 6)
  }
  ctx.restore()
}
