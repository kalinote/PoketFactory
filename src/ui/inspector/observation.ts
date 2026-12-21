import { game } from '@/app/session'
import { isTankBuilding } from '@/buildings/guards'
import { getTankHost } from '@/buildings/tanks'
import { canvasContext, element } from '@/ui/dom'
import { drawMachineObservation } from '@/ui/inspector/observation/machines'
import { hasObserveView } from '@/ui/inspector/tabState'
import { ui } from '@/ui/state'
import { getBuildingAt } from '@/world/grid'

import { drawTankView } from './observation/tank'
export function renderObservation(dt = 0) {
  const obsPane = element('tankObservePane')
  if (!obsPane || !obsPane.classList.contains('show')) return
  if (!ui.selectedCell) return
  const b = getBuildingAt(game, ui.selectedCell.x, ui.selectedCell.y)
  if (!b || !hasObserveView(b.type)) return

  ui.observationTime += dt
  const canvas = element('tankObserveCanvas', 'canvas')
  const footer = element('tankObserveFooter')
  if (!canvas) return

  const rect = canvas.getBoundingClientRect()
  const W = Math.max(300, Math.round(rect.width || 380))
  const H = Math.max(210, Math.round(rect.height || 236))
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
  }
  const ctx = canvasContext(canvas)
  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, W, H)

  let obsTank = b
  let obsX = ui.selectedCell.x,
    obsY = ui.selectedCell.y
  if (b.type === 'tank_ext') {
    const th = getTankHost(game, obsX, obsY)
    if (th) {
      obsTank = th.b
      obsX = th.x
      obsY = th.y
    }
  }
  if (!isTankBuilding(obsTank)) {
    drawMachineObservation(ctx, W, H, footer, b, ui.selectedCell.x, ui.selectedCell.y, ui.observationTime)
  } else drawTankView(ctx, obsTank, obsX, obsY, W, H, footer)
  ctx.restore()
}
