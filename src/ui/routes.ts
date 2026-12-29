import { pixelRatio } from '@/rendering/detail'
import { METRIC, stepLength, SLOPE_DEG } from '@/data/scale'
import { pathMetrics } from '@/world/space/lines'
import { profileSegment } from '@/rendering/route-section'
import { routeHead } from '@/world/routing/estimate'
import { game } from '@/app/session'
import { isBeltType, isDragPipeTool } from '@/buildings/kinds'
import { formatLevel } from '@/data/structure'
import type { RoutePlan } from '@/world/plan'
import type { RouteMode } from '@/world/routing/profile'
import { heightOf, siteOf } from '@/world/space/geometry'
import { columnAt } from '@/world/space/surface'
import { canvasContext, element } from './dom'
import { ui } from './state'

const settings = new Map<string, RouteMode>()
export function modeFor(tool: string): RouteMode {
  if (!settings.has(tool)) {
    try {
      if (localStorage.getItem('pf.route.' + tool) === 'bed') settings.set(tool, 'bed')
    } catch {
      /* private browsing */
    }
  }
  return settings.get(tool) ?? 'auto'
}
export function syncMode() {
  const tool = ui.activeTool
  const control = element('routeMode', 'button')
  control.hidden = !(isBeltType(tool) || isDragPipeTool(tool))
  if (control.hidden) return
  const bed = modeFor(tool) === 'bed'
  control.textContent = bed ? '贴底铺设' : '自动支架'
  control.title = bed ? '沿地面或液底走线 · 点按改为自动支架' : '按两端高度跨越障碍并补架 · 点按改为贴底铺设'
  control.setAttribute('aria-pressed', String(bed))
}
export function toggleMode() {
  const tool = ui.activeTool
  const mode = modeFor(tool) === 'bed' ? 'auto' : 'bed'
  settings.set(tool, mode)
  try {
    localStorage.setItem('pf.route.' + tool, mode)
  } catch {
    /* in-memory setting */
  }
  syncMode()
  const route = ui.pendingRoute ?? ui.route
  route?.setMode(mode)
  refreshReview()
}
export function review(route: RoutePlan | null) {
  ui.pendingRoute = route
  ui.buildPreview = null
  refreshReview()
}

function plot(route: RoutePlan, crest?: number, limit?: number) {
  const o = route.order!
  const c = element('routeProfile', 'canvas')
  c.hidden = !o.ids.length
  if (c.hidden) return
  const points = o.ids.map(siteOf),
    grades = points.map((p) => columnAt(game.world, p.x, p.y, Math.max(route.level, p.z)))
  const low = Math.min(...grades.map((p) => p.bed), ...points.map((p) => p.z)) - 1
  const high = Math.max(...points.map((p) => p.z)) + 1
  let steps = 0
  const index = points.map((p, i) =>
    i && (p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y) ? ++steps : steps,
  )
  const width = c.clientWidth,
    height = c.clientHeight,
    dpr = pixelRatio(width, height)
  c.width = Math.round(width * dpr)
  c.height = Math.round(height * dpr)
  const ctx = canvasContext(c)
  ctx.scale(dpr, dpr)
  const pitch = stepLength(game.world.space)
  const unit = Math.min((width - 24) / ((steps + 1) * pitch), height / (high - low + 0.5))
  const cellWidth = unit * pitch
  const x = (i: number) => width / 2 + (index[i]! - steps / 2) * cellWidth
  const y = (z: number) => (high - z + 0.2) * unit
  for (const [i, g] of grades.entries()) {
    const left = x(i) - cellWidth / 2
    ctx.fillStyle = '#77563f'
    ctx.fillRect(left, y(g.bed), cellWidth + 0.3, height)
    if (g.depth > 0) {
      ctx.fillStyle = '#1e7899'
      ctx.fillRect(left, y(g.top), cellWidth + 0.3, g.depth * unit)
    }
    const post = o.posts.get(o.ids[i]!) ?? game.world.space.posts.get(o.ids[i]!)
    if (post) {
      const top = y(points[i]!.z + 0.25)
      ctx.fillStyle = '#ffc776'
      ctx.fillRect(x(i) - 1.5, top, 3, y(post.foot) - top)
      ctx.fillRect(x(i) - 4, top, 8, 2)
    }
  }
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(x(0), y(points[0]!.z + 0.25))
  for (let i = 1; i < points.length; i++)
    profileSegment(ctx, x(i - 1), y(points[i - 1]!.z + 0.25), x(i), y(points[i]!.z + 0.25), unit)
  ctx.strokeStyle = '#092131'
  ctx.lineWidth = 3.5
  ctx.stroke()
  ctx.strokeStyle = '#79f7de'
  ctx.lineWidth = 2
  ctx.setLineDash([4, 4])
  ctx.stroke()
  ctx.setLineDash([])
  for (const i of [0, points.length - 1]) {
    ctx.beginPath()
    ctx.fillStyle = '#fff8cd'
    ctx.arc(x(i), y(points[i]!.z + 0.25), 3, 0, Math.PI * 2)
    ctx.fill()
  }
  for (const [id, color] of [
    [crest, '#ffcd71'],
    [limit, '#ff998a'],
  ] as const) {
    if (id === undefined) continue
    const i = o.ids.indexOf(id)
    if (i < 0) continue
    const cx = x(i),
      cy = y(points[i]!.z + 0.25)
    ctx.beginPath()
    ctx.fillStyle = color
    if (color === '#ffcd71') {
      ctx.moveTo(cx, Math.max(cy - 3, 9))
      ctx.lineTo(cx - 5, Math.max(cy - 11, 1))
      ctx.lineTo(cx + 5, Math.max(cy - 11, 1))
    } else {
      ctx.arc(cx, cy, 5, 0, Math.PI * 2)
    }
    ctx.fill()
  }
}
export function refreshReview() {
  const route = ui.pendingRoute
  const panel = element('routeReview')
  panel.hidden = !route
  if (!route) return
  const o = route.order!
  const error = route.reason(game)
  const ends = o.ids.length
    ? formatLevel(heightOf(o.ids[0]!)) + ' → ' + formatLevel(heightOf(o.ids.at(-1)!))
    : ''
  const summary = element('routeSummary')
  summary.textContent = error || ends + ' · ' + o.ids.length + ' 格 · 新增 ' + o.posts.size + ' 根支架'
  if (!error && game.world.space.scale === METRIC) {
    const { length, slopes, vertical } = pathMetrics(game.world.space, o.ids)
    const line = document.createElement('span')
    line.className = 'route-hydraulics'
    const pieces = [length.toFixed(2) + ' m']
    if (slopes) pieces.push('斜段 ' + SLOPE_DEG.toFixed(1) + '°')
    if (vertical) pieces.push('竖段 ' + vertical + ' m')
    line.textContent = pieces.join(' · ')
    summary.appendChild(line)
  }
  const head = error ? undefined : routeHead(game, o)
  if (head) {
    const line = document.createElement('span')
    line.className = 'route-hydraulics'
    const parts = ['最高 ' + formatLevel(heightOf(head.highest))]
    if (head.warning)
      parts.push(head.warning + (head.limit !== undefined ? ' ' + formatLevel(heightOf(head.limit)) : ''))
    else if (head.flow !== undefined)
      parts.push(Math.round(head.flow) + ' L/s · 预计余压 ' + head.remaining!.toFixed(2) + ' bar')
    else if (head.available !== undefined) parts.push('静压差 ' + head.available.toFixed(3) + ' bar')
    line.textContent = parts.join(' · ')
    line.classList.toggle('limited', !!head.warning)
    summary.appendChild(line)
  }
  summary.classList.toggle('blocked', !!error)
  const ok = element('routeConfirm', 'button')
  ok.disabled = !!error
  ok.textContent = '铺设' + (o.cost ? ' $' + o.cost : '')
  plot(route, head?.highest, head?.limit)
}
