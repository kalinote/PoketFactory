import { game } from '@/app/session'
import type { Position } from '@/core/types/building'
import type { Face, Fitting, Plate } from '@/core/types/space'
import { formatLevel } from '@/data/structure'
import { atLevel } from '@/world/space/levels'
import type { Edit } from '@/world/space/edit'
import { element } from '../dom'
import { ui } from '../state'

export type Page = 'inspect' | 'ground' | 'parts' | 'section' | 'samples'
export type Action = 'dig' | 'fill' | 'panel' | 'shell' | 'remove' | 'pour'
export interface Preview {
  start: Position
  end: Position
  level: number
  commands: Edit[]
  count: number
  message: string
  error: boolean
  warning?: boolean
}
export const workshop = {
  open: false,
  page: 'inspect' as Page,
  tool: 'dig' as Action,
  ghost: true,
  focus: null as Position | null,
  dir: 5 as Face,
  material: 'iron' as Plate,
  fitting: 'wall' as Fitting,
  opening: 1,
  height: 0.05,
  span: 0,
  thickness: 1,
  layers: 1,
  liters: 250,
  feed: 'water',
  temperature: 25,
  axis: 'x' as 'x' | 'y',
  preview: null as Preview | null,
  undo: null as null | { run: () => boolean; elapsed: number },
  changed: true,
}

export function closeWorkshop() {
  workshop.open = false
  workshop.preview = null
  workshop.undo = null
  element('zWorkshop').hidden = true
  element('zOpen').setAttribute('aria-expanded', 'false')
  document.body.classList.remove('z-active')
  syncRail()
}

export function syncRail() {
  const { level, space } = game.world
  const label = formatLevel(level)
  if (element('zHome').textContent !== label) element('zHome').textContent = label
  element('zUp', 'button').disabled = level === space.maxZ
  element('zDown', 'button').disabled = level === space.minZ
  element('zGhost').hidden = level === space.minZ || (!workshop.open && level === 0)
  element('zGhost').setAttribute('aria-pressed', String(workshop.ghost))
}

export function resetWorkshop() {
  workshop.focus = null
  workshop.feed = 'water'
  workshop.temperature = 25
  workshop.liters = 250
  workshop.page = 'inspect'
  workshop.layers = 1
  workshop.fitting = 'wall'
  workshop.material = 'iron'
  workshop.thickness = workshop.opening = 1
  workshop.height = 0.05
  workshop.span = 0
  workshop.dir = 5
  workshop.changed = true
  closeWorkshop()
}

export function switchLevel(z: number) {
  const { level, space } = game.world
  if (z === level && ui.airView?.layer) {
    ui.airView = { ...ui.airView, layer: 0 }
    return true
  }
  if (z === level || z < space.minZ || z > space.maxZ) return false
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
  workshop.preview = null
  workshop.undo = null
  workshop.changed = true
  game.world = atLevel(game, z).world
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
