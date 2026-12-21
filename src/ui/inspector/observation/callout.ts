export interface ObservationFrame {
  ctx: CanvasRenderingContext2D
  W: number
  H: number
  gx: number
  gy: number
  t: number
  setFooter: (
    description: string,
    left: string,
    right: string,
    leftClass?: string,
    rightClass?: string,
  ) => void
}
export function drawObserveCallout(
  ctx: CanvasRenderingContext2D,
  dotX: number,
  dotY: number,
  rightX: number,
  cardY: number,
  color: string,
  title: string,
  line1: string,
  line2: string,
  W: number,
  drawDivider: boolean,
  slotH: number,
) {
  const swatchY = cardY + 12
  const elbowX = dotX + 18
  const lineEndX = rightX - 5
  ctx.strokeStyle = '#090f1c'
  ctx.lineWidth = 3.2
  ctx.beginPath()
  ctx.moveTo(dotX, dotY)
  ctx.lineTo(elbowX, dotY)
  ctx.lineTo(lineEndX - 8, swatchY)
  ctx.lineTo(lineEndX, swatchY)
  ctx.stroke()
  ctx.strokeStyle = '#94a3b8'
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.moveTo(dotX, dotY)
  ctx.lineTo(elbowX, dotY)
  ctx.lineTo(lineEndX - 8, swatchY)
  ctx.lineTo(lineEndX, swatchY)
  ctx.stroke()
  ctx.fillStyle = '#0f172a'
  ctx.beginPath()
  ctx.arc(dotX, dotY, 3.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#f8fafc'
  ctx.lineWidth = 1.4
  ctx.stroke()

  ctx.fillStyle = color
  ctx.beginPath()
  if (ctx.roundRect) ctx.roundRect(rightX, swatchY - 7, 12, 12, 3)
  else ctx.rect(rightX, swatchY - 7, 12, 12)
  ctx.fill()
  ctx.strokeStyle = '#e2e8f0'
  ctx.lineWidth = 1
  ctx.stroke()

  const tx = rightX + 17
  const maxW = Math.max(76, W - tx - 4)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#f1f5f9'
  ctx.font = '700 11px sans-serif'
  ctx.fillText(title, tx, swatchY, maxW)
  ctx.fillStyle = '#cbd5e1'
  ctx.font = '600 10px sans-serif'
  ctx.fillText(line1, tx, swatchY + 13, maxW)
  if (line2) {
    ctx.fillStyle = '#93a4c3'
    ctx.font = '500 9.5px sans-serif'
    ctx.fillText(line2, tx, swatchY + 24, maxW)
  }
  if (drawDivider) {
    ctx.strokeStyle = 'rgba(148,163,184,0.16)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(rightX, cardY + slotH - 3)
    ctx.lineTo(W - 6, cardY + slotH - 3)
    ctx.stroke()
  }
}
