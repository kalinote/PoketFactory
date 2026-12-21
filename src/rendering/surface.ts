import { canvasContext, element } from '@/ui/dom'
export const canvas = element('gameCanvas', 'canvas')

export const ctx = canvasContext(canvas)

export const stageWrap = element('stageWrap')

export function drawRoundedRect(x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
