import { isSiteTool } from '@/data/tools'
import { refreshReview } from '../routes'
import { cam, releaseInspectorOffset } from '@/rendering/camera'
import { game } from '@/app/session'
import type { Position } from '@/core/types/building'
import type { WorldState } from '@/core/types/game'
import type { Face, Fitting, Plate } from '@/core/types/space'
import { formatLevel } from '@/data/structure'
import { atLevel } from '@/world/space/levels'
import type { Edit } from '@/world/space/edit'
import type { WallEdge } from '@/world/space/stroke'
import type { Construction } from '@/world/space/plan'
import type { FaceHit } from '@/world/space/surface'
import { element } from '../dom'
import { ui } from '../state'

export type Action = Construction | 'pour'
export type Sheet = 'menu' | 'params' | 'probe' | 'faces'
export interface Preview {
  trace?: readonly WallEdge[]
  start: Position
  end: Position
  level: number
  commands: Edit[]
  cost: number
  count: number
  message: string
  error: boolean
  warning?: boolean
  draft?: WorldState
  blocked: Set<number>
  risk: Set<number>
  arrows?: Map<number, Face>
  skipped: Set<number>
  stamp: string
}
const initial = () => ({
  open: false,
  follow: true,
  returnToSurface: false,
  toHeight: false,
  fixedPlane: false,
  offset: null as { from: Position; to: Position } | null,
  page: 'inspect' as 'inspect' | 'edit' | 'section',
  sheet: null as Sheet | null,
  tool: 'dig' as Action,
  reveal: false,
  focus: null as Position | null,
  hit: false,
  candidates: [] as FaceHit[],
  hover: null as FaceHit | null,
  z: 0,
  dir: 5 as Face,
  edge: 0 as Face,
  material: 'iron' as Plate,
  fitting: 'wall' as Fitting,
  opening: 1,
  height: 0.05,
  span: 0,
  pore: undefined as number | undefined,
  porosity: undefined as number | undefined,
  thickness: 1,
  layers: 1,
  target: -1,
  liters: 250,
  feed: 'water',
  temperature: 25,
  axis: 'x' as 'x' | 'y',
  origin: null as {
    x: number
    y: number
    zoom: number
    level: number
    follow: boolean
    point: Position
  } | null,
  preview: null as Preview | null,
  undo: null as null | { run: () => boolean; stamp: string },
  held: null as null | { paused: boolean; speed: 1 | 2 },
  changed: true,
})
export const workshop = initial()
const ws = workshop
export function followsFooting() {
  return ws.follow && !ws.fixedPlane && ['floor', 'wall', 'rim', 'roof'].includes(ws.tool)
}
export function discardStroke() {
  ws.preview = null
  ws.changed = true
  if (ws.page === 'edit') {
    ws.sheet = null
    if (isSiteTool(ws.tool)) ws.focus = null
    ui.downTile = ui.lastDragTile = ui.pointerId = null
    ui.isPointerDown = false
    releaseTime()
  }
}
export function stamp() {
  const s = game.world.space
  return [s.revision, s.elapsed, game.economy.coins, game.runtime.creativeMode].join('/')
}
export function holdTime() {
  const r = game.runtime
  if (!ws.held) ws.held = { paused: r.paused, speed: r.speedMult }
  if (!r.paused) {
    r.paused = true
    game.emit({ type: 'hud' })
  }
}
export function releaseTime() {
  if (!ws.held) return
  game.runtime.paused = ws.held.paused
  game.runtime.speedMult = ws.held.speed
  ws.held = null
  game.emit({ type: 'hud' })
}
export function hideScale() {
  element('zScale').hidden = true
  element('zHome').setAttribute('aria-expanded', 'false')
}
export function restoreOffset() {
  const saved = workshop.offset
  if (!saved) return
  // Keep any deliberate pan made while the sheet was open.
  if (cam.x === saved.to.x && cam.y === saved.to.y) Object.assign(cam, saved.from)
  workshop.offset = null
}
export function closeWorkshop() {
  discardStroke()
  releaseTime()
  hideScale()
  restoreOffset()
  ws.open = ws.hit = false
  ws.hover = null
  if (game.world.level >= 0) ws.reveal = false
  ws.sheet = ws.origin = ws.preview = ws.undo = null
  ws.page = 'inspect'
  element('zWorkshop').hidden = true
  document.body.classList.remove('z-active')
  syncRail()
}
export function levelLabel(z: number) {
  return z === 0 ? '地表' : z < 0 ? '地下 ' + -z + ' 层' : '地上 ' + z + ' 层'
}
export function syncRail() {
  const z = game.world.level
  const label = ws.follow ? '地貌' : z === 0 ? 'Z0' : levelLabel(z)
  element('zLevel').textContent = label
  element('zHome').setAttribute('aria-label', '选择高度 · ' + label)
  element('zHome').dataset.level = String(z)
  element('zHome').title = (ws.follow ? '跟随地面' : formatLevel(z)) + ' · Page Up / Down · Home 回到地貌'
  for (const btn of document.querySelectorAll<HTMLElement>('#zScale [data-level]'))
    btn.setAttribute('aria-pressed', String(btn.dataset.level === (ws.follow ? 'surface' : String(z))))
}
export function resetWorkshop() {
  Object.assign(ws, initial())
  closeWorkshop()
}
export function switchLevel(z: number, follow = false) {
  const { level, space } = game.world
  const same = z === level && ws.follow === follow
  if (same && ui.airView?.layer) {
    ui.airView = { ...ui.airView, layer: 0 }
    return true
  }
  if (same || !Number.isInteger(z) || z < space.minZ || z > space.maxZ) return false
  if (ws.page === 'edit') discardStroke()
  ws.follow = follow
  ws.fixedPlane = false
  ws.returnToSurface = false
  ws.z = z
  if (ui.boxSelection) {
    releaseTime()
    releaseInspectorOffset()
  }
  if (ui.longPressTimer) clearTimeout(ui.longPressTimer)
  if (ui.rightDemolishTimer) clearTimeout(ui.rightDemolishTimer)
  ui.longPressTimer = ui.rightDemolishTimer = null
  ui.longPressTile = ui.rightDemolishTile = null
  ui.selectedCell = ui.selectedTerrain = ui.hoverTile = ui.buildPreview = ui.targetTile = null
  ui.downTile = ui.lastDragTile = ui.route = null
  ui.isPointerDown = ui.boxSelecting = ui.rightButtonDown = false
  ui.pinchWorldCenter = ui.boxSelection = ui.pointerId = null
  ui.lastVisibleSelection = ui.statsLastBKey = ui.portSignature = ''
  ui.particles = []
  element('inspectorBar').classList.remove('show')
  element('batchDemolishBar').classList.remove('show')
  element('undoRoute').hidden = true
  hideScale()
  workshop.sheet = null
  workshop.changed = true
  game.world = atLevel(game, z).world
  // An underground slice cuts away the ceiling as well as the rock above it.
  workshop.reveal = !follow && z < 0
  if (ui.pendingRoute) {
    ui.pendingRoute.setEndLevel(z)
    refreshReview()
  }
  if (ui.airView) {
    ui.airView.layer = 0
    ui.airView = { ...ui.airView }
    element('airHeight').hidden = z !== 0 || game.world.atmosphere.map.layers === 1
  }
  ui.terrainCacheDirty = true
  syncRail()
  game.emit({ type: 'hud' })
  return true
}
