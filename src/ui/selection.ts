import { game } from '@/app/session'
import type { Position } from '@/core/types/building'
import type { Site } from '@/core/types/space'
import { cam, clampCamera, updateZoomLabel } from '@/rendering/camera'
import { element } from './dom'
import { ui } from './state'
import { hideScale, restoreOffset, switchLevel, workshop as ws } from './space/state'

export interface Pin extends Site {
  label: string
  bad?: boolean
}
interface Selection {
  pick?: (tile: Position, event: PointerEvent) => void
  cancel: () => void
  update?: () => void
  restore: () => void
  marks: Pin[]
}
export let selection: Selection | undefined
let next = 0
export function updateSelection(time: number) {
  if (selection?.update && time >= next) {
    selection.update()
    next = time + 230
  }
}
export function locate(p: Site) {
  switchLevel(p.z)
  const size = cam.zoom * ui.tileSize
  const aside = element('signalDock')
  const rect = aside.getBoundingClientRect()
  const bottom = aside.classList.contains('picking') || rect.width > 0.65 * ui.viewW
  const center = bottom ? ui.viewW / 2 : rect.left > 40 ? rect.left / 2 : (rect.right + ui.viewW) / 2
  cam.x = center - (p.x + 0.5) * size
  cam.y = ((bottom ? rect.top : ui.viewH) + 60) * 0.5 - (p.y + 0.5) * size
  clampCamera()
}

// One exclusive input mode for both control wires and read-only goals.
// A candidate is just a coordinate until the explicit confirmation.
export function beginSelection(onReturn: () => void) {
  if (selection) endSelection()
  if (ws.open) restoreOffset()
  const camera = { x: cam.x, y: cam.y, zoom: cam.zoom }
  const { open, focus, z, dir, hit, follow, sheet, returnToSurface } = ws
  const { level } = game.world
  const { selectedCell, selectedTerrain } = ui
  ws.open = false
  element('zWorkshop').hidden = true
  ui.selectedCell = ui.selectedTerrain = null
  const dock = element('signalDock')
  dock.hidden = false
  document.body.classList.add('map-select')
  const state: Selection = {
    marks: [],
    cancel: () => endSelection(),
    restore: () => {
      switchLevel(level, follow)
      Object.assign(ws, { open, focus, z, dir, hit, sheet, returnToSurface, changed: true })
      element('zWorkshop').hidden = !open
      Object.assign(cam, camera)
      Object.assign(ui, { selectedCell, selectedTerrain })
      updateZoomLabel()
      onReturn()
    },
  }
  selection = state
  return { state, dock }
}
export function cancelSelection() {
  if (!selection) return false
  if (!element('zScale').hidden) hideScale()
  else selection.cancel()
  return true
}
export function endSelection(restore = true) {
  if (!selection) return
  const previous = selection
  selection = undefined
  document.body.classList.remove('map-select')
  const dock = element('signalDock')
  dock.hidden = true
  dock.replaceChildren()
  dock.classList.remove('picking')
  hideScale()
  if (restore) previous.restore()
}

export function actionButton(title: string, action: () => void, className = '') {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = title
  btn.className = className
  btn.onclick = action
  return btn
}
export function header(title: string, action = () => endSelection()) {
  const row = document.createElement('div')
  row.className = 'map-heading'
  const label = document.createElement('strong')
  label.textContent = title
  const close = actionButton('×', action)
  close.setAttribute('aria-label', '关闭选点')
  row.append(label, close)
  return row
}
