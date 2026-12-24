import type { LiquidLayer, Space } from '@/core/types/space'
import { FLUIDS } from '@/data/fluids'
import { solidColor } from '@/data/phase'

const colors = new WeakMap<LiquidLayer, string>()
export function layerColor(l: LiquidLayer) {
  const keys = Object.keys(l.fluids)
  if (keys.length === 1) return FLUIDS[keys[0]!]!.color
  const known = colors.get(l)
  if (known) return known
  const mixed = mixtureColor(l.fluids, l.liters)
  colors.set(l, mixed)
  return mixed
}

export function mixtureColor(fluids: LiquidLayer['fluids'], liters: number) {
  let r = 0,
    g = 0,
    b = 0
  for (const key in fluids) {
    let hex = FLUIDS[key]!.color.slice(1)
    if (hex.length === 3)
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('')
    const rgb = parseInt(hex, 16)
    const ratio = fluids[key]! / liters
    r += ratio * ((rgb >> 16) & 255)
    g += ratio * ((rgb >> 8) & 255)
    b += ratio * (rgb & 255)
  }
  return '#' + [r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')
}

// Identical bottom-to-top ruler on the map and in the cross-section.
// Hatching stays visible for deposits thinner than a display pixel.
export function drawContents(
  ctx: CanvasRenderingContext2D,
  s: Space,
  id: number,
  cap: number,
  x: number,
  y: number,
  width: number,
  height: number,
  precise = false,
) {
  const cell = s.liquids.get(id),
    bed = s.deposits.get(id)
  if (!cell && !bed) return
  const dy = height / cap
  let end = y + height
  if (bed) {
    const thickness = Math.max(2, bed.liters * dy)
    ctx.fillStyle = solidColor(Object.keys(bed.amounts)[0]!)
    ctx.fillRect(x, end - thickness, width, thickness)
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, end - thickness, width, thickness)
    ctx.clip()
    ctx.beginPath()
    for (let n = 0; n < width + thickness; n += 5) {
      ctx.moveTo(x + n, end)
      ctx.lineTo(x + n - thickness, end - thickness)
    }
    ctx.strokeStyle = '#0b1a20cc'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()
    end -= bed.liters * dy
  }
  if (cell)
    for (const layer of cell.layers) {
      const thickness = layer.liters * dy
      end -= thickness
      ctx.fillStyle = layerColor(layer)
      ctx.fillRect(x, end, width, precise ? thickness : Math.max(1, thickness))
      if (thickness >= 2 && !precise) {
        ctx.fillStyle = '#ffffff99'
        ctx.fillRect(x, end, width, 1)
      }
    }
}
