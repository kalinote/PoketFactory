import { game } from '@/app/session'
import { isBelt } from '@/buildings/guards'
import { COLS, DX, DY, ROWS } from '@/data/balance'
import { drawBelts, drawTunnelCovers } from '@/rendering/belts'
import { cam } from '@/rendering/camera'
import { drawItem } from '@/rendering/items'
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

import { direction } from '@/core/directions'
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
  const structure = drawGroundFeatures(visX0, visY0, visX1, visY1)
  const beltCells = drawBelts()
  drawPipes(visX0, visY0, visX1, visY1)
  for (let y = visY0; y <= visY1; y++) {
    for (let x = visX0; x <= visX1; x++) {
      const b = getBuildingAt(game, x, y)
      if (
        !b ||
        isBelt(b) ||
        b.type === 'pipe' ||
        b.type === 'insulated_pipe' ||
        b.type === 'hp_pipe' ||
        b.type === 'heat_pipe'
      )
        continue
      drawMachineTile(x, y, b, false)
    }
  }

  // 4. Items moving on belts & splitters
  for (let y = visY0; y <= visY1; y++) {
    for (let x = visX0; x <= visX1; x++) {
      const b = getBuildingAt(game, x, y)
      if (!(isBelt(b) || b?.type === 'splitter') || !b.item) continue
      const p = b.item.progress
      let fx, fy
      if (p < 0.5) {
        const t = p * 2
        const fromDir = direction(b.item.fromDir)
        const sx = 0.5 + DX[fromDir] * 0.5
        const sy = 0.5 + DY[fromDir] * 0.5
        fx = sx + (0.5 - sx) * t
        fy = sy + (0.5 - sy) * t
      } else {
        const t = (p - 0.5) * 2
        const ex = 0.5 + DX[b.dir] * 0.5
        const ey = 0.5 + DY[b.dir] * 0.5
        fx = 0.5 + (ex - 0.5) * t
        fy = 0.5 + (ey - 0.5) * t
      }
      drawItem(
        (x + fx) * ui.tileSize,
        (y + fy) * ui.tileSize,
        b.item.type,
        1,
        b.item.temp,
        b.item.mat || null,
      )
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
