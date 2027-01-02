import { drawOldFootings, drawPatina } from './ruins'
import type { Located } from '@/core/types/building'
import { detail, OVERVIEW, selectDetail } from './detail'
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
import { drawMeasurements } from './measurements'
import { drawParticles } from '@/rendering/particles'
import { drawPipes } from '@/rendering/pipes'
import { ctx } from '@/rendering/surface'
import { drawGroundFeatures, drawStructure, drawJoints } from './space'
import { drawTerrain } from '@/rendering/terrain'
import { ui } from '@/ui/state'
import { getBuildingAt } from '@/world/grid'

export function render(visualDt = 0) {
  if (!game.world.grid || game.world.grid.length < ROWS) return
  selectDetail(cam.zoom, ui.dpr)
  const w = ui.tileSize * COLS
  const h = ui.tileSize * ROWS
  ctx.clearRect(0, 0, ui.viewW + 1, ui.viewH + 1)

  ctx.save()
  // Align every layer to the same device pixel, including the cached blocks.
  // Keep the original camera and input coordinates at full precision.
  ctx.translate(Math.round(cam.x * ui.dpr) / ui.dpr, Math.round(cam.y * ui.dpr) / ui.dpr)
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
  const machines: Located[] = []
  const relics: Located[] = []
  const t = ui.tileSize
  ctx.beginPath()
  for (let y = visY0; y <= visY1; y++) {
    for (let x = visX0; x <= visX1; x++) {
      const b = getBuildingAt(game, x, y)
      if (b?.relic) relics.push({ x, y, b })
      if (!b || isBelt(b) || isDragPipeTool(b.type)) continue
      machines.push({ x, y, b })
      if (detail.level !== OVERVIEW && b.type !== 'valve') {
        // A single shadow pass behind the transport layer also preserves
        // the direction of sunlight when a machine is rotated.
        if (ctx.roundRect) ctx.roundRect(x * t + 5, y * t + 7, t - 3, t - 3, 5)
        else ctx.rect(x * t + 5, y * t + 7, t - 3, t - 3)
      }
    }
  }
  drawOldFootings(relics)
  if (machines.length && detail.level !== OVERVIEW) {
    ctx.fillStyle = '#10161955'
    ctx.fill()
  }
  const beltCells = drawBelts(visX0, visY0, visX1, visY1)
  drawPipes(visX0, visY0, visX1, visY1)
  for (const { x, y, b } of machines) drawMachineTile(x, y, b)
  drawPatina(relics)
  for (const { x, y, b } of beltCells) if (b.item) drawCargo(x, y, b)
  for (const { x, y, b } of machines) if (b.type === 'splitter' && b.item) drawCargo(x, y, b)

  drawTunnelCovers(beltCells)
  if (!ui.airView) drawJoints(visX0, visY0, visX1, visY1)
  if (ui.airView) drawAirOverlay(ui.airView, visX0, visY0, visX1, visY1, visualDt)
  else {
    drawOverlays()
    drawParticles()
  }
  drawStructure(structure)
  drawMeasurements()
  if (!ui.airView) drawDemolitionOverlay(w)
  ctx.restore()
}
