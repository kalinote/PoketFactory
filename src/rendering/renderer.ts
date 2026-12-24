import { game } from '@/app/session'
import { isBelt } from '@/buildings/guards'
import { isDragPipeTool } from '@/buildings/kinds'
import { COLS, ROWS } from '@/data/balance'
import { drawBelts, drawTunnelCovers } from '@/rendering/belts'
import { cam } from '@/rendering/camera'
import { drawCargo } from '@/rendering/items'
import { drawMachineTile } from '@/rendering/machines'
import { drawAirOverlay } from './air'
import { drawOverlays, drawDemolitionOverlay } from '@/rendering/overlays'
import { drawParticles } from '@/rendering/particles'
import { drawPipes } from '@/rendering/pipes'
import { ctx } from '@/rendering/surface'
import { drawGroundFeatures, drawStructure, drawJoints } from './space'
import { drawTerrain } from '@/rendering/terrain'
import { ui } from '@/ui/state'
import { getBuildingAt } from '@/world/grid'

export function render(visualDt = 0) {
  if (!game.world.grid || game.world.grid.length < ROWS) return
  const w = ui.tileSize * COLS
  const h = ui.tileSize * ROWS
  ctx.clearRect(0, 0, ui.viewW, ui.viewH)

  ctx.save()
  ctx.translate(cam.x, cam.y)
  ctx.scale(cam.zoom, cam.zoom)
  // Viewport culling bounds (1-tile margin so edges & connected pipes never clip)
  const visX0 = Math.max(0, Math.floor(-cam.x / (ui.tileSize * cam.zoom)) - 1)
  const visY0 = Math.max(0, Math.floor(-cam.y / (ui.tileSize * cam.zoom)) - 1)
  const visX1 = Math.min(COLS - 1, Math.ceil((ui.viewW - cam.x) / (ui.tileSize * cam.zoom)) + 1)
  const visY1 = Math.min(ROWS - 1, Math.ceil((ui.viewH - cam.y) / (ui.tileSize * cam.zoom)) + 1)

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)'
  ctx.lineWidth = 2 / cam.zoom
  ctx.strokeRect(-1, -1, w + 2, h + 2)

  drawTerrain(w, h, visX0, visY0, visX1, visY1)
  const structure = drawGroundFeatures(visX0, visY0, visX1, visY1, game.runtime.paused ? 0 : visualDt)
  const beltCells = drawBelts(visX0, visY0, visX1, visY1)
  drawPipes(visX0, visY0, visX1, visY1)
  for (let y = visY0; y <= visY1; y++) {
    for (let x = visX0; x <= visX1; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b || isBelt(b) || isDragPipeTool(b.type)) continue
      drawMachineTile(x, y, b, false)
    }
  }

  // 4. Items moving on belts & splitters
  for (let y = visY0; y <= visY1; y++) {
    for (let x = visX0; x <= visX1; x++) {
      const b = getBuildingAt(game, x, y)
      if (isBelt(b) || b?.type === 'splitter') drawCargo(x, y, b)
    }
  }

  drawTunnelCovers(beltCells)
  if (!ui.airView) drawJoints(visX0, visY0, visX1, visY1)
  if (ui.airView) drawAirOverlay(ui.airView, visX0, visY0, visX1, visY1, visualDt)
  else {
    drawOverlays()
    drawParticles()
  }
  drawStructure(structure)
  if (!ui.airView) drawDemolitionOverlay(w)
  ctx.restore()
}
