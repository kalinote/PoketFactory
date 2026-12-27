import { canvasContext } from '@/ui/dom'
import { detail, nextDetail, type Detail } from './detail'

type Painter = (ctx: CanvasRenderingContext2D, level: number) => void

// A sprite can be drawn at many positions. Keep one copy per zoom band,
// never per tile. Retire older bands first when the device rotates or zooms.
export class TextureBank {
  private readonly entries = new Map<string, HTMLCanvasElement>()
  private bytes = 0
  private readonly pending = new Map<string, () => void>()
  private scheduled = false
  private readonly budget: number
  constructor(budget: number) {
    this.budget = budget
  }
  get byteLength() {
    return this.bytes
  }
  // Prepaint the next zoom band for visible artwork only. The idle queue
  // never evicts a used tile or blocks the main loop on a busy device.
  private warm(key: string, quality: Detail, units: number, paint: Painter) {
    if (typeof requestIdleCallback === 'undefined' || this.bytes >= this.budget * 0.65) return
    const id = key + '/' + quality.level + '/' + quality.pixels
    if (this.entries.has(id) || this.pending.has(id)) return
    this.pending.set(id, () => {
      if (
        quality === nextDetail &&
        !this.entries.has(id) &&
        this.bytes + quality.pixels ** 2 * 4 <= this.budget * 0.65
      )
        this.get(key, quality, units, paint)
    })
    if (!this.scheduled) {
      this.scheduled = true
      requestIdleCallback(this.drain)
    }
  }
  private drain = (time: IdleDeadline) => {
    const start = performance.now()
    for (const [key, task] of this.pending) {
      if (time.timeRemaining() < 2 || performance.now() - start > 2) break
      this.pending.delete(key)
      task()
    }
    this.scheduled = this.pending.size > 0
    if (this.scheduled) requestIdleCallback(this.drain)
  }

  get(key: string, quality: Detail, units: number, paint: Painter) {
    const side = quality.pixels
    const id = key + '/' + quality.level + '/' + side
    const hit = this.entries.get(id)
    if (hit) {
      this.entries.delete(id)
      this.entries.set(id, hit)
      return hit
    }
    const cost = side * side * 4
    while (cost <= this.budget && this.bytes + cost > this.budget && this.entries.size) {
      const first = this.entries.keys().next().value!
      const old = this.entries.get(first)!
      this.bytes -= old.width * old.height * 4
      this.entries.delete(first)
      old.width = old.height = 0
    }
    const tile = document.createElement('canvas')
    tile.width = tile.height = side
    const c = canvasContext(tile)
    c.scale(side / units, side / units)
    paint(c, quality.level)
    if (cost <= this.budget) {
      this.entries.set(id, tile)
      this.bytes += cost
      if (quality === detail && nextDetail) this.warm(key, nextDetail, units, paint)
    }
    return tile
  }
}
export const sprites = new TextureBank(24 * 1024 * 1024)
