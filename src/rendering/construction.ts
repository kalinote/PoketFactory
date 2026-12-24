import { formatLevel } from '@/data/structure'
import { profileLabels } from './route-section'
import { siteOf } from '@/world/space/geometry'
import { drawPost } from './space'
import { game } from '@/app/session'
import { isBelt } from '@/buildings/guards'
import { ui } from '@/ui/state'
import { getBuildingAt, parseKey } from '@/world/grid'
import { cam } from './camera'
import { ctx, drawRoundedRect } from './surface'
import { drawArrow } from './items'

export function constructionLabel(text: string, x: number, y: number, color: string) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(1 / cam.zoom, 1 / cam.zoom)
  ctx.font = 'bold 13px system-ui'
  const width = Math.min(ui.viewW - 12, ctx.measureText(text).width + 24)
  const screen = cam.x + x * cam.zoom
  const offset = Math.max(width / 2 + 5 - screen, Math.min(ui.viewW - screen - width / 2 - 5, 0))
  const top = cam.y + y * cam.zoom < 155 ? 44 : -56
  ctx.fillStyle = '#142126'
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  drawRoundedRect(offset - width / 2, top - 15, width, 30, 7)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, offset, top, width - 20)
  ctx.restore()
}
export function drawConstruction() {
  const t = ui.tileSize
  const route = ui.route ?? ui.pendingRoute
  ctx.save()
  if (route) {
    const reason = route.reason(game)
    const color = reason ? '#ff9178' : '#ffcc67'
    const o = route.order
    if (o) {
      const points = o.ids.length
        ? o.ids.map(siteOf)
        : [...route.tiles.values()].map((p) => ({ ...p, z: route.level }))
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      for (const { x, y } of points) ctx.lineTo((x + 0.5) * t, (y + 0.5) * t)
      ctx.lineWidth = t * 0.45
      ctx.strokeStyle = '#081c27c9'
      ctx.stroke()
      ctx.lineWidth = t * 0.14
      ctx.strokeStyle = color
      ctx.setLineDash([t * 0.26, t * 0.2])
      ctx.stroke()
      ctx.setLineDash([])
      const labels = profileLabels(points)
      for (const [i, p] of points.entries()) {
        const id = o.ids[i],
          cx = (p.x + 0.5) * t,
          cy = (p.y + 0.5) * t
        const bad = route.blocked(p)
        const post = id !== undefined && (o.posts.has(id) || game.world.space.posts.has(id))
        const b = id === undefined ? undefined : o.changes.get(id)
        if (post) {
          ctx.save()
          ctx.translate(cx, cy)
          ctx.scale(t / 38, t / 38)
          drawPost()
          ctx.restore()
        } else if (b && isBelt(b)) drawArrow(cx, cy, b.dir, t * 0.32, color)
        if (!bad && !post && !labels.has(i)) continue
        ctx.fillStyle = bad ? '#8e322c' : post ? '#644417' : '#122630'
        const y = cy + (post ? -0.38 : 0) * t
        drawRoundedRect(cx - t * 0.44, y - 9, t * 0.88, 18, 5)
        ctx.fill()
        ctx.fillStyle = bad ? '#ffe7df' : post ? '#ffda8e' : '#c4f6ec'
        ctx.font = 'bold 11px monospace'
        ctx.textAlign = 'center'
        ctx.fillText(bad ? '×' : formatLevel(p.z), cx, y + 4, t * 0.82)
      }
      const last = points.at(-1)
      if (last && !ui.pendingRoute)
        constructionLabel(
          reason || o.ids.length + ' 格 · 支架 ' + o.posts.size + ' · $' + route.cost,
          (last.x + 0.5) * t,
          (last.y + 0.5) * t,
          color,
        )
      ctx.restore()
      return
    }
    let count = 0
    for (const at of route.tiles.values()) {
      const { x, y } = at
      const b = getBuildingAt(route.preview, x, y)
      const blocked = route.blocked(at)
      if (
        !blocked &&
        b &&
        !isBelt(b) &&
        !['pipe', 'hp_pipe', 'insulated_pipe', 'heat_pipe', 'bridge'].includes(b.type)
      )
        continue
      if (!blocked && !b) continue
      count++
      ctx.fillStyle = blocked ? '#7d2a24e0' : '#1c292ed9'
      ctx.strokeStyle = blocked ? '#ff7762' : color
      ctx.lineWidth = 1.7
      drawRoundedRect(x * t + 1, y * t + 1, t - 2, t - 2, 6)
      ctx.fill()
      ctx.stroke()
      const cx = (x + 0.5) * t,
        cy = (y + 0.5) * t
      if (isBelt(b)) drawArrow(cx, cy, b.dir, t * 0.33, color)
      else {
        ctx.fillStyle = color
        ctx.textAlign = 'center'
        ctx.font = 'bold 19px sans-serif'
        ctx.fillText(blocked ? '×' : b?.type === 'bridge' ? '桥' : '•', cx, cy + 6)
      }
    }
    if (ui.lastDragTile)
      constructionLabel(
        `${count} 格 $${route.cost}${reason ? ' · ' + reason : ''}`,
        (ui.lastDragTile.x + 0.5) * t,
        (ui.lastDragTile.y + 0.5) * t,
        color,
      )
  } else {
    const mine = ui.activeTool === 'miner'
    if (mine || ui.activeTool === 'pump') {
      const sources = mine ? game.world.ores : game.world.obstacles
      for (const [key, type] of Object.entries(sources)) {
        if (!mine && type !== 'water') continue
        const [x, y] = parseKey(key)
        if (getBuildingAt(game, x, y)) continue
        ctx.strokeStyle = type === 'copper_ore' ? '#ffaf59' : '#90d9d4aa'
        ctx.lineWidth = 2
        drawRoundedRect(x * t + 2, y * t + 2, t - 4, t - 4, 5)
        ctx.stroke()
      }
    }
    const at = ui.targetTile
    if (at && (!mine || !getBuildingAt(game, at.x, at.y))) {
      const { x, y } = at
      ctx.lineWidth = 3
      ctx.strokeStyle = '#ffcf69'
      ctx.strokeRect(x * t, y * t, t, t)
      if (!ui.buildPreview)
        constructionLabel(
          mine
            ? '铜矿'
            : ui.activeTool === 'pan'
              ? '铜矿线'
              : ui.activeTool === 'belt'
                ? '从出口拖向交易中心'
                : '接入电网',
          (x + 0.5) * t,
          (y + 0.5) * t,
          '#ffcf69',
        )
    }
  }
  ctx.restore()
}
