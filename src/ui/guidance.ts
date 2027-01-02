import { AREA } from '@/data/atmosphere'
import { siteOf } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { game } from '@/app/session'
import type { Position } from '@/core/types/building'
import type { BuildingId } from '@/data/buildings'
import { getMissionPower } from '@/progression/power'
import { getBuildingAt, parseKey } from '@/world/grid'
import { cam, clampCamera, updateZoomLabel } from '@/rendering/camera'
import { ui } from './state'

export function frameSite(points: Position[], maxZoom = 1) {
  if (!points.length) return
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y)
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys)
  const t = ui.tileSize
  cam.zoom = Math.max(
    cam.minZoom,
    Math.min(
      maxZoom,
      ui.viewW / ((right - left + 4) * t),
      Math.max(160, ui.viewH - 256) / ((bottom - top + 3) * t),
    ),
  )
  cam.x = ui.viewW / 2 - ((left + right + 1) * t * cam.zoom) / 2
  cam.y = ui.viewH / 2 - ((top + bottom + 1) * t * cam.zoom) / 2
  clampCamera()
  updateZoomLabel()
  return cam.zoom
}
// Restored structures may be many screens away from the starter hub.
// Project each occupied column once, irrespective of the saved height.
export function frameStructures() {
  const s = game.world.space
  if (!s.enabled) return false
  const points = new Map<string, Position>()
  const add = (id: number) => {
    const { x, y } = siteOf(id)
    points.set(x + ',' + y, { x, y })
  }
  for (const p of s.panels.values()) add(p.cell)
  for (const id of s.changed) add(id)
  for (const id of s.liquids.keys()) if (!s.hydrology?.beds.has(id % AREA)) add(id)
  if (!points.size) return false
  frameSite([...points.values()], 1.4)
  return true
}
export function hubBounds() {
  const { x, y } = game.world.hubOrigin
  return [
    { x, y },
    { x: x + 3, y: y + 3 },
  ]
}
export function frameStarter() {
  const points = hubBounds()
  game.world.grid.forEach((row, y) =>
    row.forEach((b, x) => {
      if (b && !b.relic) points.push({ x, y })
    }),
  )
  const ore = nextTask()?.at
  if (ore) points.push(ore)
  frameSite(points, 1.28)
  if (ore && cam.zoom < 0.68) frameSite(points.slice(0, -1), 1.28)
}

type Guide = { title: string; action: string; tool: BuildingId | 'pan'; at?: Position }
export function nextTask(): Guide | null {
  if (game.progress.stageIndex !== 0) return null
  const surface = atLevel(game, 0)
  const p = game.progress.stageProg
  const { x: hx, y: hy } = game.world.hubOrigin
  let closest: Position | undefined, mine: Position | undefined
  let dist = Infinity
  for (const [key, ore] of Object.entries(surface.world.ores)) {
    if (ore !== 'copper_ore') continue
    const [x, y] = parseKey(key)
    const b = getBuildingAt(surface, x, y)
    if (b?.type === 'miner') {
      mine = { x, y }
      if (b.powered && b.powerRatio > 0) break
    } else if (!b) {
      const d = Math.hypot(x - hx - 1.5, y - hy - 1.5)
      if (d < dist) {
        closest = { x, y }
        dist = d
      }
    }
  }
  const count = p.s1_ore_cu ?? 0
  if (count < 6 && !mine && closest)
    return { title: '在橙色铜矿上放采矿机', action: '定位铜矿', tool: 'miner', at: closest }
  const b = mine && getBuildingAt(surface, mine.x, mine.y)
  if (count < 6 && b && !b.powered)
    return { title: '用输电端覆盖铜矿机', action: '连接电网', tool: 'terminal', at: mine }
  if ((count < 6 && b && b.powerRatio === 0) || ((p.s1_power ?? 0) < 8 && getMissionPower(game).supply < 40))
    return {
      title: `带载供电 ${Math.round(getMissionPower(game).supply)} / 40 kW · 保持 8 秒`,
      action: '增加电源',
      tool: 'solar',
      at: mine,
    }
  if (count < 6 && mine && count > 0)
    return { title: `铜矿已交付 · ${count}/6`, action: '查看线路', tool: 'pan', at: mine }
  if (count < 6 && mine)
    return { title: `运送铜矿到交易中心 · ${count}/6`, action: '铺传送带', tool: 'belt', at: mine }
  return null
}
