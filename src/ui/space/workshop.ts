import { feed } from './materials'
import { game } from '@/app/session'
import { drainAt } from '@/simulation/space/ports'
import { sfxRotate } from '@/audio/effects'
import type { Position } from '@/core/types/building'
import type { Face, Fitting, Plate } from '@/core/types/space'
import { COLS, ROWS } from '@/data/balance'
import { cam, clampCamera, updateZoomLabel } from '@/rendering/camera'
import { FACES, panelAt, siteOf } from '@/world/space/geometry'
import { element } from '../dom'
import { showToast, updateHUD } from '../hud'
import { updateInspector } from '../inspector/inspector'
import { ui } from '../state'
import { selectTool } from '../toolbar'
import { editing, previewEdit, submitEdit, undoEdit } from './editor'
import { refreshWorkshop } from './panel'
import { selectedId } from './probe'
import { experiments, loadSample } from './samples'
import { pickSlice } from './section'
import { closeWorkshop, switchLevel, syncRail, workshop as ws, type Page, type Action } from './state'

function center() {
  if (!ws.focus) return
  const bounds = element('zWorkshop').getBoundingClientRect()
  const bottom = bounds.width > ui.viewW * 0.7
  const rail = element('zRail').getBoundingClientRect()
  const right = bottom ? ui.viewW : bounds.left
  const base = bottom ? bounds.top : ui.viewH
  const size = ui.tileSize * cam.zoom
  cam.x = (right + rail.right) / 2 - (ws.focus.x + 0.5) * size
  cam.y = (base + 70) / 2 - (ws.focus.y + 0.5) * size
  clampCamera()
  updateZoomLabel()
}
function setPage(page: Page) {
  ws.preview = null
  ws.changed = true
  ws.page = page
  ws.layers = 1
  if (page === 'ground') ws.tool = 'dig'
  if (page === 'parts') ws.tool = 'panel'
  element('zBody').scrollTop = 0
}

export function focusSpace(p: Position, dir?: Face) {
  ws.focus = { x: p.x, y: p.y }
  const id = selectedId()
  ws.dir =
    dir ??
    FACES.find(
      (d) =>
        panelAt(game.world.space, id, d)?.fitting && panelAt(game.world.space, id, d)?.fitting !== 'wall',
    ) ??
    FACES.find((d) => panelAt(game.world.space, id, d)) ??
    ws.dir
  ws.changed = true
  if (ws.page === 'samples') setPage('inspect')
  refreshWorkshop()
}

function toggle(override?: Position) {
  if (ws.open) {
    closeWorkshop()
    return
  }
  const size = cam.zoom * ui.tileSize
  const previous = ws.focus
  const onScreen =
    previous &&
    cam.x + (previous.x + 0.5) * size > 54 &&
    cam.x + (previous.x + 0.5) * size < ui.viewW &&
    cam.y + (previous.y + 0.5) * size > 55 &&
    cam.y + (previous.y + 0.5) * size < ui.viewH - 70
  const target = override ??
    ui.selectedCell ??
    ui.selectedTerrain ??
    (onScreen ? previous : null) ?? {
      x: Math.max(0, Math.min(COLS - 1, Math.floor((ui.viewW / 2 - cam.x) / size))),
      y: Math.max(0, Math.min(ROWS - 1, Math.floor((ui.viewH / 2 - cam.y) / size))),
    }
  selectTool('pan')
  ui.showPowerOverlay = ui.showThermalOverlay = false
  ws.open = true
  element('zWorkshop').hidden = false
  element('zOpen').setAttribute('aria-expanded', 'true')
  document.body.classList.add('z-active')
  setPage('inspect')
  focusSpace(target)
  syncRail()
  updateHUD()
  center()
}

function change(z: number) {
  if (switchLevel(z)) {
    sfxRotate()
    if (ws.open && ws.focus && ws.page === 'inspect') focusSpace(ws.focus)
    else refreshWorkshop()
  }
}
function refreshPreview() {
  const pv = ws.preview
  if (pv) previewEdit(pv.start, pv.end)
  else if (editing() && ws.focus && ws.page === 'parts') previewEdit(ws.focus, ws.focus)
}
function copyFace() {
  const p = panelAt(game.world.space, selectedId(), ws.dir)
  if (!p) return
  const target = siteOf(p.cell)
  change(target.z)
  ws.focus = target
  ws.dir = p.dir
  ws.material = p.material
  ws.thickness = p.thickness
  ws.fitting = p.fitting
  ws.height = p.height
  ws.span = p.span ?? 0
  ws.opening = p.opening
  ws.layers = 1
  ws.preview = null
  refreshPreview()
}

async function action(e: MouseEvent) {
  if (!(e.target instanceof Element)) return
  const button = e.target.closest('button')
  if (button) {
    const { tab, tool, face, open, go, dir, axis, sample } = button.dataset
    if (tab) setPage(tab as Page)
    if (button.dataset.plane !== undefined) {
      change(Number(button.dataset.plane))
      center()
      element('zBody').scrollTop = 0
    }
    if (tool) {
      ws.tool = tool as Action
      ws.preview = null
      ws.layers = 1
      element('zBody').scrollTop = 0
    }
    if (face !== undefined) {
      ws.dir = Number(face) as Face
      if (editing()) refreshPreview()
    }
    if (open !== undefined) {
      ws.opening = Number(open)
      refreshPreview()
    }
    if (go !== undefined) {
      const p = siteOf(Number(go))
      change(p.z)
      focusSpace(p, Number(dir) as Face)
      center()
    }
    if (axis) ws.axis = axis as 'x' | 'y'
    if (sample !== undefined) {
      const index = Number(sample)
      const experiment = experiments.get(index)
      if ((await loadSample(index)) && experiment) {
        change(experiment.focus.z)
        cam.zoom = !experiment.save ? 1 : ui.viewW < 700 ? 1.12 : 1.72
        toggle(experiment.focus)
      }
      return
    }
    switch (button.id) {
      case 'zClose':
        closeWorkshop()
        return
      case 'zLabs':
        setPage(ws.page === 'samples' ? 'inspect' : 'samples')
        break
      case 'zAdjust':
        setPage('parts')
        copyFace()
        refreshPreview()
        break
      case 'zCopy':
        copyFace()
        break
      case 'zUndo':
        undoEdit()
        break
      case 'zCancel':
        if (ws.preview) ws.preview = null
        else setPage('inspect')
        break
      case 'zConfirm':
        submitEdit()
        break
      case 'zDrain': {
        if (!game.runtime.paused) return showToast('请先暂停，再释放库存')
        if (confirm('将容器中的液体或气体排入本格？高温或高压可能影响相邻区域，排放不可撤销。')) {
          ws.undo = null
          showToast(drainAt(game, selectedId()))
        }
        break
      }
      case 'zDevice': {
        const p = ws.focus
        closeWorkshop()
        ui.selectedCell = p
        updateInspector()
        return
      }
    }
  } else if (e.target.id === 'zSlice') {
    const hit = pickSlice(e)
    if (hit) {
      change(hit.z)
      focusSpace(hit.point)
      center()
    }
  } else return
  ws.changed = true
  refreshWorkshop()
}

function field(e: Event) {
  const el = e.target
  if (el instanceof HTMLSelectElement) {
    if (el.id === 'zLiquid') {
      ws.feed = el.value
      ws.temperature = Number(feed().temp.toFixed(2))
    }
    if (el.id === 'zMaterial') ws.material = el.value as Plate
    if (el.id === 'zFitting') ws.fitting = el.value as Fitting
  } else if (el instanceof HTMLInputElement) {
    if (!Number.isFinite(el.valueAsNumber)) {
      if (e.type === 'change') {
        ws.changed = true
        refreshWorkshop()
      }
      return
    }
    const n = Math.min(Number(el.max), Math.max(Number(el.min), el.valueAsNumber))
    if (el.id === 'zLiters') ws.liters = n
    if (el.id === 'zTemp') ws.temperature = n
    if (el.id === 'zLayers') ws.layers = Math.floor(n)
    if (el.id === 'zThickness') ws.thickness = n
    if (el.id === 'zHeight') ws.height = n / 100
    if (el.id === 'zSpan') ws.span = n / 100
    if (el.id === 'zOpening') ws.opening = n / 100
  } else return
  refreshPreview()
  // Keep adjacent fields mounted when a pointer blurs the first field.
  // Otherwise a change handler can discard the tap on the next control.
  ws.changed = el instanceof HTMLSelectElement
  if (el instanceof HTMLInputElement && e.type === 'change') {
    const n = Math.min(Number(el.max), Math.max(Number(el.min), el.valueAsNumber))
    el.value = String(el.id === 'zLayers' ? Math.floor(n) : n)
  }
  refreshWorkshop()
}

function ghost() {
  ws.ghost = !ws.ghost
  syncRail()
}
export function workshopKey(e: KeyboardEvent) {
  if (e.altKey || e.ctrlKey || e.metaKey) return false
  const key = e.key.toLowerCase()
  if (key === 'pageup') change(game.world.level + 1)
  else if (key === 'pagedown') change(game.world.level - 1)
  else if (key === 'home') change(0)
  else if (key === 'z') toggle()
  else if (key === 'g') ghost()
  else if (ws.open && key === 'escape') {
    if (ws.preview) {
      ws.preview = null
      refreshWorkshop()
    } else closeWorkshop()
  } else if (ws.open && key === 'enter' && ws.preview && !(e.target instanceof HTMLButtonElement)) {
    submitEdit()
    refreshWorkshop()
  } else return false
  e.preventDefault()
  return true
}
export function bindWorkshop() {
  element('zUp').onclick = () => change(game.world.level + 1)
  element('zDown').onclick = () => change(game.world.level - 1)
  element('zHome').onclick = () => change(0)
  element('zOpen').onclick = () => toggle()
  element('zGhost').onclick = ghost
  element('zWorkshop').addEventListener('click', action)
  element('zWorkshop').addEventListener('input', (e) => {
    if (e.target instanceof HTMLInputElement) field(e)
  })
  element('zWorkshop').addEventListener('change', field)
  syncRail()
}
