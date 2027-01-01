import { COLS, ROWS } from '@/data/balance'
import { canvasContext } from '@/ui/dom'
import { ui } from '@/ui/state'
import { detail } from './detail'
import { cam } from './camera'
import { ctx } from './surface'
import { SliceViews } from './slice-views'

// Blocks are addressed in world pixels at the current display scale. A
// stationary view costs only native-size blits. Panning recycles the blocks
// which just left the viewport, independent of the total area of the map.
const span = 384
type Paint = (c: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) => void
interface Block {
  x: number
  y: number
  c: CanvasRenderingContext2D
}
const visible = new Map<number, Block>()
const spare: CanvasRenderingContext2D[] = []
const slices = new SliceViews()
let previous = 0
let quality = detail
function takeBlock() {
  const recycled = spare.pop()
  if (recycled) return recycled
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = span
  return canvasContext(canvas)
}
function retire(id: number, block: Block) {
  visible.delete(id)
  spare.push(block.c)
}
function invalidate(scale: number, switched: boolean) {
  const pitch = scale * ui.tileSize
  if (
    switched ||
    ui.terrainCacheDirty ||
    previous !== scale ||
    quality.level !== detail.level ||
    quality.pixels !== detail.pixels ||
    ui.terrainCells.size > 32
  ) {
    for (const [id, block] of visible) retire(id, block)
  } else
    for (const pos of ui.terrainCells) {
      // A common edge reaches half a cell into its neighbour.
      const x = ((pos % COLS) + 0.5) * pitch,
        y = (Math.floor(pos / COLS) + 0.5) * pitch
      for (const [id, block] of visible)
        if (
          x + pitch >= block.x &&
          x - pitch <= block.x + span &&
          y + pitch >= block.y &&
          y - pitch <= block.y + span
        )
          retire(id, block)
    }
}

export function backdrop(paint: Paint, switched = false, slice?: number) {
  const { dpr, viewW, viewH, tileSize } = ui
  const scale = dpr * cam.zoom
  const pitch = scale * tileSize
  const width = COLS * pitch,
    height = ROWS * pitch
  const left = Math.round(cam.x * dpr),
    top = Math.round(cam.y * dpr)
  const x0 = Math.max(0, Math.floor(-left / span) * span),
    y0 = Math.max(0, Math.floor(-top / span) * span)
  const x1 = Math.min(width, Math.round(viewW * dpr) - left),
    y1 = Math.min(height, Math.round(viewH * dpr) - top)
  const stride = Math.ceil(width / span)
  invalidate(scale, switched)
  const zooming = previous !== 0 && previous !== scale
  previous = scale
  quality = detail
  if (slice === undefined || ui.terrainCacheDirty || ui.terrainCells.size) slices.clear()
  const region = (c: CanvasRenderingContext2D, x: number, y: number, r: number, b: number) => {
    paint(
      c,
      Math.floor(x / pitch) - 1,
      Math.floor(y / pitch) - 1,
      Math.floor(r / pitch),
      Math.floor(b / pitch),
    )
  }
  // While pinching, draw the visible sprites directly. Avoid resampling the
  // prior frame or constructing an entire new cache per pointer event.
  if (zooming && !switched) {
    // The transient frame has no block boundaries. Cull up to the
    // viewport itself, keeping region()'s north/west seam margin.
    region(ctx, Math.max(0, -left), Math.max(0, -top), x1, y1)
    return
  }
  // Seed a return view when first displaying a map, before leaving it.
  const prepare = switched || ui.terrainCacheDirty
  if (slice !== undefined && slices.draw(slice, prepare, scale, left, top, region)) {
    // The two bounded sheets replace the ordinary viewport blocks.
    for (const c of spare) c.canvas.width = 0
    spare.length = 0
    return
  }
  for (const [id, block] of visible)
    if (block.x < x0 || block.x >= x1 || block.y < y0 || block.y >= y1) retire(id, block)
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, left, top)
  for (let y = y0; y < y1; y += span)
    for (let x = x0; x < x1; x += span) {
      const id = (y / span) * stride + x / span
      let block = visible.get(id)
      if (!block) {
        const c = takeBlock()
        c.setTransform(1, 0, 0, 1, 0, 0)
        c.clearRect(0, 0, span, span)
        c.setTransform(scale, 0, 0, scale, -x, -y)
        region(c, x, y, x + span, y + span)
        block = { x, y, c }
        visible.set(id, block)
      }
      ctx.drawImage(block.c.canvas, x, y)
    }
  ctx.restore()
  // One spare row suffices for diagonal pans. Release excess on resize.
  while (spare.length > Math.ceil((viewW * dpr) / span) + 1) spare.pop()!.canvas.width = 0
}
