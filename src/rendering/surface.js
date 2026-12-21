// { x1, y1, x2, y2 }

// Canvas layout & Camera metrics
export const canvas = document.getElementById('gameCanvas')

export const ctx = canvas.getContext('2d')

export const stageWrap = document.getElementById('stageWrap')

export const BASE_TILE = 38

export function drawRoundedRect(x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
