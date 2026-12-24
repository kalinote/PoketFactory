import { canvasContext, element } from '@/ui/dom'
export const canvas = element('gameCanvas', 'canvas')

export const ctx = canvasContext(canvas)

export const stageWrap = element('stageWrap')

export function drawRoundedRect(x: number, y: number, w: number, h: number, r: number, target = ctx) {
  target.beginPath()
  target.moveTo(x + r, y)
  target.arcTo(x + w, y, x + w, y + h, r)
  target.arcTo(x + w, y + h, x, y + h, r)
  target.arcTo(x, y + h, x, y, r)
  target.arcTo(x, y, x + w, y, r)
  target.closePath()
}
