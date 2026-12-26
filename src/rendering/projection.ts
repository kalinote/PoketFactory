import { workshop } from '@/ui/space/state'
import { game } from '@/app/session'
import { isBelt } from '@/buildings/guards'
import { isDragPipeTool } from '@/buildings/kinds'
import { DIRECTIONS } from '@/core/directions'
import { DX, DY } from '@/data/balance'
import { getBuildingAt } from '@/world/grid'
import type { GameState, WorldState } from '@/core/types/game'
import { canvasContext } from '@/ui/dom'
import { ui } from '@/ui/state'
import { buildingAt, heightOf, siteOf } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { deviceOpacity, type Column } from '@/world/space/surface'
import { drawBelts, drawTunnelCovers } from './belts'
import { drawCargo } from './items'
import { drawMachineTile } from './machines'
import { drawPipes } from './pipes'
import { ctx } from './surface'

// Composite the casing, contents, flanges and chevrons once. Applying
// opacity to individual strokes would darken every join under water.
let buffer: CanvasRenderingContext2D | undefined

export function projectDevices(w: WorldState) {
  const views = new Map<number, GameState>()
  return (c: Column) => {
    const id = c.device
    if (id < 0 || heightOf(id) === game.world.level || (!workshop.follow && heightOf(id) > game.world.level))
      return
    const opacity = deviceOpacity(w, c)
    if (!opacity) return
    const b = buildingAt(w, id)
    if (!b) return
    const { x, y, z } = siteOf(id)
    const size = ui.tileSize
    if (!isBelt(b) && !isDragPipeTool(b.type)) {
      ctx.save()
      ctx.globalAlpha = opacity
      ctx.beginPath()
      ctx.rect(0, 0, 38, 38)
      ctx.clip()
      ctx.scale(38 / size, 38 / size)
      ctx.translate(-x * size, -y * size)
      drawMachineTile(x, y, b, !workshop.follow)
      ctx.restore()
      return
    }
    let view = views.get(z)
    if (!view) {
      view = atLevel({ ...game, world: w }, z)
      views.set(z, view)
    }
    if (!buffer) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 128
      buffer = canvasContext(canvas)
    }
    const side = buffer.canvas.width
    buffer.save()
    buffer.clearRect(0, 0, side, side)
    buffer.scale(side / size, side / size)
    buffer.translate(-x * size, -y * size)
    if (isBelt(b)) {
      const cells = drawBelts(x, y, x, y, view, buffer)
      drawCargo(x, y, b, buffer)
      // Include the part of a moving item that has crossed the tile edge.
      for (const d of DIRECTIONS) {
        const nx = x + DX[d],
          ny = y + DY[d]
        const neighbor = getBuildingAt(view, nx, ny)
        if (isBelt(neighbor) && neighbor.item) drawCargo(nx, ny, neighbor, buffer)
      }
      drawTunnelCovers(cells, buffer)
    } else drawPipes(x, y, x, y, view, buffer)
    buffer.restore()
    ctx.save()
    ctx.globalAlpha = opacity
    ctx.drawImage(buffer.canvas, 0, 0, 38, 38)
    ctx.restore()
  }
}
