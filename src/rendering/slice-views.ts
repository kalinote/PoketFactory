import { canvasContext } from '@/ui/dom'
import { ui } from '@/ui/state'
import { detail, type Detail } from './detail'
import { ctx } from './surface'

type Context = CanvasRenderingContext2D
type Paint = (c: Context, x: number, y: number, right: number, bottom: number) => void
type Layer = {
  id: number
  scale: number
  x: number
  y: number
  quality: Detail
  canvas: HTMLCanvasElement
}

// Keep only static ground and decorations. Never copy the main canvas:
// animated liquids, machines and hidden transport lines change independently.
const pad = 72
const maxPixels = 1536 * 1024 // two RGBA buffers together <= 12 MiB
export class SliceViews {
  private recent: Layer[] = []
  private until = 0

  clear() {
    for (const l of this.recent) l.canvas.width = 0
    this.recent.length = 0
    this.until = 0
  }

  draw(id: number, prepare: boolean, scale: number, left: number, top: number, paint: Paint) {
    const layers = this.recent
    if (!prepare && !layers.length) return false
    const w = Math.round(ui.viewW * ui.dpr)
    const h = Math.round(ui.viewH * ui.dpr)
    // Give the short axis room for a pan plus a pinch on a retina screen.
    // Keep the same total memory cap even on a rotated phone.
    const wider = w < h && ui.dpr > 1 && (w + 4 * pad) * (h + 2 * pad) <= maxPixels
    const taller = h < w && ui.dpr > 1 && (h + 4 * pad) * (w + 2 * pad) <= maxPixels
    const padX = wider ? 2 * pad : pad
    const padY = taller ? 2 * pad : pad
    const width = w + 2 * padX
    const height = h + 2 * padY
    if (layers.length && (layers[0]!.canvas.width !== width || layers[0]!.canvas.height !== height))
      this.clear()
    if (width * height > maxPixels || width > 4096 || height > 4096) return false
    const i = layers.findIndex((l) => l.id === id)
    const layer = i < 0 ? undefined : layers[i]
    if (layer) {
      const ratio = layer.scale / scale
      const x = -left * ratio - layer.x
      const y = -top * ratio - layer.y
      // A return from a pinch may straddle two very close zoom factors.
      // Reproject at the exact camera position only during the transition.
      // Once steady, the normal blocks always paint at native scale.
      if (prepare) this.until = performance.now() + 200
      if (
        layer.quality.level === detail.level &&
        layer.quality.pixels === detail.pixels &&
        x >= 0 &&
        y >= 0 &&
        x + w * ratio <= width &&
        y + h * ratio <= height &&
        (layer.scale === scale || (Math.abs(ratio - 1) < 0.04 && performance.now() < this.until))
      ) {
        if (i === 0 && layers.length > 1) layers.reverse()
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.drawImage(layer.canvas, x, y, w * ratio, h * ratio, 0, 0, w, h)
        ctx.restore()
        return true
      }
    }
    // On long pans resume incremental blocks, never rebuild a whole sheet
    // for each strip exposed by a drag.
    if (!prepare) {
      this.clear()
      return false
    }
    const reusable = i >= 0 ? layers.splice(i, 1)[0] : layers.length >= 2 ? layers.shift() : undefined
    const canvas = reusable?.canvas ?? document.createElement('canvas')
    if (!reusable) {
      canvas.width = width
      canvas.height = height
    }
    const c = canvasContext(canvas)
    if (reusable) {
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.clearRect(0, 0, width, height)
    }
    const x = -left - padX,
      y = -top - padY
    c.setTransform(scale, 0, 0, scale, -x, -y)
    paint(c, x, y, x + width, y + height)
    layers.push({ id, scale, x, y, quality: detail, canvas })
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(canvas, -padX, -padY)
    ctx.restore()
    return true
  }
}
