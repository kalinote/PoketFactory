import { feed } from './materials'
import { game } from '@/app/session'
import { drainAt } from '@/simulation/space/ports'
import { sfxRotate } from '@/audio/effects'
import type { Position } from '@/core/types/building'
import type { Face, Fitting, Plate } from '@/core/types/space'
import { COLS, ROWS } from '@/data/balance'
import { cam, clampCamera, updateZoomLabel } from '@/rendering/camera'
import {
  buildingAt,
  panelAt,
  siteOf,
  heightOf,
  cellId,
  adjacent,
  opposite,
  solid,
  liquidAt,
} from '@/world/space/geometry'
import { element } from '../dom'
import { showToast, updateHUD } from '../hud'
import { updateInspector } from '../inspector/inspector'
import { ui } from '../state'
import { selectTool } from '../toolbar'
import { editing, previewEdit, submitEdit, undoEdit } from './editor'
import { primary, refreshWorkshop } from './panel'
import { bindKitSwipe, changeKit, selectKit } from './toolMenu'
import { selectedId } from './probe'
import { pickSlice } from './section'
import {
  closeWorkshop,
  switchLevel,
  syncRail,
  workshop as ws,
  hideScale,
  releaseTime,
  restoreOffset,
  suspended,
  type Action,
} from './state'

import { columnAt, pickFaces, type FaceHit } from '@/world/space/surface'
import { rectangle } from '@/world/space/plan'
import { canvas } from '@/rendering/surface'

function show() {
  if (!ws.sheet) restoreOffset()
  ws.changed = true
  refreshWorkshop()
}
export function frameSelection() {
  if (!ws.open || !ws.focus || suspended()) return
  const box = element('zBar').getBoundingClientRect()
  const rail = element('zRail').getBoundingClientRect()
  const body = element('zBody')
  const base = canvas.getBoundingClientRect()
  const a = ws.preview
  const r = rectangle(a?.start ?? ws.focus, a?.end ?? ws.focus)
  if (a?.trace)
    for (const edge of a.trace) {
      r.left = Math.min(r.left, edge.x)
      r.top = Math.min(r.top, edge.y)
      r.right = Math.max(r.right, edge.x)
      r.bottom = Math.max(r.bottom, edge.y)
    }
  const size = ui.tileSize * cam.zoom
  const before = { x: cam.x, y: cam.y }
  const x = base.left + cam.x + r.left * size,
    y = base.top + cam.y + r.top * size
  const width = (r.right - r.left + 1) * size,
    height = (r.bottom - r.top + 1) * size
  const sheet = body.hidden ? null : body.getBoundingClientRect()
  const left = base.left + 8,
    right = base.right - 8 - width
  const clampX = right < left ? x : Math.min(right, Math.max(left, x))
  // Check the closest clear space above and beside the controls. Avoid a
  // full-screen recenter when a short horizontal nudge is sufficient.
  const options = [clampX, rail.right + 8, box.right + 8]
  if (sheet) options.push(sheet.right + 8)
  let best = Infinity,
    dx = clampX - x,
    dy = 0
  for (const px of options) {
    if (px > right || px < left) continue
    const high = Math.max(base.top + 62, px < rail.right + 8 ? rail.bottom + 8 : 0)
    let low = px < box.right + 8 ? box.top - 12 : base.bottom - 8
    if (sheet && px < sheet.right + 8) low = Math.min(low, sheet.top - 12)
    if (low - high < height) continue
    const py = Math.min(low - height, Math.max(high, y))
    const distance = (px - x) ** 2 + (py - y) ** 2
    if (distance < best) {
      best = distance
      dx = px - x
      dy = py - y
    }
  }
  cam.x += dx
  cam.y += dy
  clampCamera()
  if (ws.sheet && ws.page !== 'section' && (before.x !== cam.x || before.y !== cam.y)) {
    ws.offset = { from: ws.offset?.from ?? before, to: { x: cam.x, y: cam.y } }
  }
}

function choose(hit: FaceHit) {
  const { x, y, z } = siteOf(hit.cell)
  ws.focus = { x, y }
  ws.z = z
  ws.dir = hit.dir
  ws.hit = true
  ws.sheet = null
}
function offset(p: Position, event?: PointerEvent) {
  const size = cam.zoom * ui.tileSize
  const rect = canvas.getBoundingClientRect()
  const fx = event ? (event.clientX - rect.left - cam.x) / size - p.x : 0.5
  const fy = event ? (event.clientY - rect.top - cam.y) / size - p.y : 0.5
  return { fx, fy }
}

export function hoverSurface(p: Position | null, event: PointerEvent) {
  ws.hover = null
  const w = game.world
  if (
    !p ||
    event.pointerType !== 'mouse' ||
    ui.activeTool !== 'pan' ||
    ui.isPointerDown ||
    ws.preview ||
    !w.space.panels.size
  )
    return
  const { fx, fy } = offset(p, event)
  ws.hover = pickFaces(w, p.x, p.y, fx, fy, ws.reveal)[0] ?? null
}
function inspect(p: Position, event?: PointerEvent) {
  const w = game.world
  const c = columnAt(w, p.x, p.y, w.level, ws.reveal)
  const { fx, fy } = offset(p, event)
  const distances = [fy, 1 - fx, 1 - fy, fx]
  ws.edge = distances.indexOf(Math.min(...distances)) as Face
  ws.footprint = null
  // Navigating from a machine or power grid keeps the equipment in
  // focus. A roof covering it belongs to another elevation.
  const device = !event && buildingAt(w, cellId(p.x, p.y, w.level))
  ws.candidates = device ? [] : pickFaces(w, p.x, p.y, fx, fy, ws.reveal)
  ws.focus = { x: p.x, y: p.y }
  ws.z = device || c.cut || w.level !== 0 ? w.level : heightOf(c.liquid >= 0 ? c.liquid : c.floor)
  ws.hit = false
  ws.dir = 5
  ws.sheet = null
  if (ws.candidates[0]) choose(ws.candidates[0])
  if (ws.candidates.length > 1) ws.sheet = 'faces'
}
function open() {
  if (ws.open) return
  selectTool('pan')
  ui.showPowerOverlay = ui.showThermalOverlay = false
  ws.open = true
  ws.page = 'inspect'
  element('zWorkshop').hidden = false
  document.body.classList.add('z-active')
  syncRail()
  updateHUD()
}
export function focusSpace(p: Position, event?: PointerEvent) {
  if (ws.preview) return
  open()
  if (ws.page === 'section') {
    ws.focus = p
    ws.z = game.world.level
  } else inspect(p, event)
  show()
  frameSelection()
}

function toggle() {
  if (ws.open) {
    closeWorkshop()
    return
  }
  const size = cam.zoom * ui.tileSize
  const p = ui.selectedCell ??
    ui.selectedTerrain ??
    ui.hoverTile ?? {
      x: Math.max(0, Math.min(COLS - 1, Math.floor((ui.viewW / 2 - cam.x) / size))),
      y: Math.max(0, Math.min(ROWS - 1, Math.floor((ui.viewH / 2 - cam.y) / size))),
    }
  focusSpace(p)
}

function refreshPreview() {
  const p = ws.preview
  if (p && !suspended()) previewEdit(p.start, p.end, p.trace)
}
function change(z: number) {
  if (ui.isPointerDown) return
  if (switchLevel(z)) {
    sfxRotate()
    if (ws.page === 'inspect' && ws.open && ws.focus) inspect(ws.focus)
    if (ws.page === 'section') ws.z = z
    refreshPreview()
    show()
  }
}
function start(tool: Action) {
  if (!ws.focus || suspended()) return
  const c = columnAt(game.world, ws.focus.x, ws.focus.y, game.world.level, ws.reveal)
  const panel = ws.hit && panelAt(game.world.space, selectedId(), ws.dir)
  if ((tool === 'panel' || tool === 'remove') && !panel) return
  const previous = ws.preview
  ws.page = 'edit'
  ws.tool = tool
  if (tool === 'post' || (tool !== 'panel' && tool !== 'remove' && game.world.level !== 0))
    ws.z = game.world.level
  ws.layers = 1
  ws.target = Math.max(game.world.space.minZ, c.bed - 1)
  ws.sheet = null
  if (tool === 'panel' && panel) {
    ws.material = panel.material
    ws.thickness = panel.thickness
    ws.opening = panel.opening
    ws.fitting = panel.fitting === 'wall' ? 'inlet' : panel.fitting
    ws.span = panel.span ?? 0
    ws.height = panel.height
    if (panel.fitting !== 'wall') ws.sheet = 'params'
  } else if (tool === 'wall') ws.dir = ws.edge
  else if (tool === 'pour') ws.sheet = 'params'
  else if (tool === 'floor') ws.dir = 5
  else if (tool === 'roof') ws.dir = 4
  const single = ['panel', 'remove', 'pour'].includes(tool)
  previewEdit(single ? ws.focus : (previous?.start ?? ws.focus), ws.focus)
  show()
  frameSelection()
}
function section() {
  if (!ws.focus) return
  const point = ws.focus
  const w = game.world
  ws.origin = { ...cam, level: w.level, point }
  ws.sheet = null
  ws.page = 'section'
  // Prefer slicing along the narrow channel joining the selected cell.
  const score = (d: Face) => {
    let id = cellId(point.x, point.y, ws.z)
    let n = 0
    for (let i = 0; i < 6; i++) {
      id = adjacent(w.space, id, d)
      if (id < 0 || solid(w, id)) break
      n += (liquidAt(w.space, id) > 0 ? 2 : 1) / (i + 1)
    }
    return n
  }
  ws.axis = score(0) + score(2) > score(1) + score(3) ? 'y' : 'x'
  show()
  frameSelection()
}
function returnFromSlice() {
  const o = ws.origin
  if (!o) return
  ws.page = 'inspect'
  ws.origin = null
  switchLevel(o.level)
  Object.assign(cam, { x: o.x, y: o.y, zoom: o.zoom })
  updateZoomLabel()
  inspect(o.point)
  show()
}
function cancelEdit() {
  ws.preview = null
  ws.page = 'inspect'
  releaseTime()
  if (ws.focus) inspect(ws.focus)
  show()
}
export function back() {
  if (!element('zScale').hidden) {
    hideScale()
    return
  }
  if (ws.sheet) {
    const focus = element('zBody').contains(document.activeElement)
    ws.sheet = null
    show()
    if (focus) element('zTarget').focus({ preventScroll: true })
    return
  }
  if (ws.page === 'section') returnFromSlice()
  else if (ws.preview) cancelEdit()
  else closeWorkshop()
}
function confirmJob() {
  if (suspended()) {
    change(ws.preview!.level)
    return
  }
  if (ws.page === 'section') {
    returnFromSlice()
    return
  }
  if (ws.page === 'inspect') {
    action(primary())
    return
  }
  const { tool, z, dir, preview } = ws
  if (!submitEdit()) {
    refreshWorkshop()
    return
  }
  ws.sheet = null
  ws.page = 'inspect'
  if (ws.focus) {
    const id = cellId(ws.focus.x, ws.focus.y, z)
    if (['panel', 'floor', 'roof', 'wall'].includes(tool) && panelAt(game.world.space, id, dir))
      choose({ cell: id, dir })
    else {
      inspect(ws.focus)
      if (preview && ['dig', 'grade', 'dredge', 'tunnel'].includes(tool))
        ws.footprint = { start: preview.start, end: preview.end }
    }
  }
  show()
}
function action(key: string) {
  if (key === 'close') return closeWorkshop()
  if (key.startsWith('face')) {
    const hit = ws.candidates[Number(key.slice(4))]
    if (hit) choose(hit)
  } else if (key === 'section') return section()
  else if (key === 'probe') {
    element('toast').classList.remove('show')
    ws.sheet = 'probe'
  } else if (key === 'flip') {
    const other = adjacent(game.world.space, selectedId(), ws.dir)
    if (other < 0) return showToast('这一侧在世界边界外')
    choose({ cell: other, dir: opposite[ws.dir] })
    ws.sheet = 'params'
    ws.preview = null
    previewEdit(ws.focus!, ws.focus!)
  } else if (key === 'reveal') {
    ws.reveal = !ws.reveal
    if (ws.focus) inspect(ws.focus)
  } else return start(key as Action)
  show()
  frameSelection()
}

function click(e: MouseEvent) {
  if (!(e.target instanceof Element)) return
  const b = e.target.closest('button')
  if (!b) {
    if (e.target.id === 'zSlice') {
      const hit = pickSlice(e)
      if (hit) {
        ws.focus = hit.point
        change(hit.z)
        show()
        frameSelection()
      }
    }
    return
  }
  const { act, go, dir, plane, kit } = b.dataset
  if (kit) {
    if (b.getAttribute('aria-pressed') !== 'true') {
      selectKit(element('zBody'), kit)
      sfxRotate()
    }
    return
  }
  if (act) {
    if (ws.sheet === 'menu') restoreOffset()
    return action(act)
  }
  if (plane !== undefined) {
    if (Number(plane) === game.world.level && ws.focus) {
      inspect(ws.focus)
      show()
    } else change(Number(plane))
    return
  }
  if (go !== undefined) {
    const hit = siteOf(Number(go))
    change(hit.z)
    choose({ cell: Number(go), dir: Number(dir) as Face })
    show()
    frameSelection()
    return
  }
  switch (b.id) {
    case 'zTarget':
      if (ws.sheet) ws.sheet = null
      else if (editing()) {
        if (ws.tool === 'remove' || ws.tool === 'tunnel') return
        ws.sheet = 'params'
      } else ws.sheet = 'menu'
      break
    case 'zParameter':
      ws.sheet = ws.sheet === 'params' ? null : 'params'
      break
    case 'zRemove':
      return start('remove')
    case 'zConfirm':
      return confirmJob()
    case 'zCancel':
      if (ws.page === 'section') ws.axis = ws.axis === 'x' ? 'y' : 'x'
      else if (ws.preview) return cancelEdit()
      else if (ws.undo) {
        undoEdit()
        if (ws.focus) inspect(ws.focus)
      } else return closeWorkshop()
      break
    case 'zDrain':
      if (!game.runtime.paused) return showToast('请先暂停，再释放库存')
      if (confirm('将容器中的液体或气体排入本格？高温或高压可能影响相邻区域，排放不可撤销。')) {
        ws.undo = null
        showToast(drainAt(game, selectedId()))
      }
      break
    case 'zDevice': {
      const p = ws.focus
      change(ws.z)
      closeWorkshop()
      ui.selectedCell = p
      updateInspector()
      return
    }
  }
  show()
  if (ws.sheet === 'params' || ws.sheet === 'menu') frameSelection()
  if (ws.sheet === 'menu' && e.detail === 0)
    element('zBody').querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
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
    if (el.id === 'zGoal') ws.target = Math.floor(n)
    if (el.id === 'zPlane') ws.z = Math.floor(n)
    if (el.id === 'zLayers' || el.id === 'zRange') {
      ws.layers = Math.floor(n)
      const link = document.querySelector<HTMLInputElement>(el.id === 'zRange' ? '#zLayers' : '#zRange')
      if (link) link.value = String(ws.layers)
    }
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

export function workshopKey(e: KeyboardEvent) {
  if (e.altKey || e.ctrlKey || e.metaKey) return false
  const k = e.key.toLowerCase()
  if (ws.sheet === 'menu' && (k === 'arrowleft' || k === 'arrowright'))
    changeKit(element('zBody'), k === 'arrowright' ? 1 : -1, true)
  else if (k === 'pageup') change(game.world.level + 1)
  else if (k === 'pagedown') change(game.world.level - 1)
  else if (k === 'home') change(0)
  else if (k === 'z') toggle()
  else if (k === 'g' && !ws.preview && ws.page !== 'section') action('reveal')
  else if (k === 'escape' && (ws.open || !element('zScale').hidden)) back()
  else if (
    k === 'enter' &&
    editing() &&
    !ui.isPointerDown &&
    (!(e.target instanceof HTMLButtonElement) || e.target === element('zConfirm'))
  )
    confirmJob()
  else return false
  e.preventDefault()
  return true
}
function scale() {
  const ruler = element('zScale')
  if (!ruler.hidden) return hideScale()
  const s = game.world.space
  const values = []
  for (let z = s.maxZ; z >= s.minZ; z--)
    values.push(
      '<button data-level="' +
        z +
        '">' +
        (z === 0 ? '地表' : z > 0 ? '＋' + z + ' 层' : '−' + -z + ' 层') +
        '</button>',
    )
  ruler.innerHTML = values.join('')
  ruler.hidden = false
  element('zHome').setAttribute('aria-expanded', 'true')
  syncRail()
  const active = ruler.querySelector<HTMLElement>('[aria-pressed="true"]')!
  ruler.scrollTop = active.offsetTop - (ruler.clientHeight - active.offsetHeight) / 2
}
export function bindWorkshop() {
  bindKitSwipe(element('zBody'))
  element('zHome').onclick = scale
  element('deviceSite').onclick = () => {
    const p = ui.selectedCell
    if (p) {
      focusSpace(p)
      action('probe')
    }
  }
  element('zScale').onclick = (e) => {
    if (!(e.target instanceof HTMLButtonElement)) return
    hideScale()
    change(Number(e.target.dataset.level))
  }
  document.addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && !e.target.closest('#zRail')) hideScale()
  })
  element('zWorkshop').addEventListener('click', click)
  element('zWorkshop').addEventListener('input', (e) => {
    if (e.target instanceof HTMLInputElement) field(e)
  })
  element('zWorkshop').addEventListener('change', field)
  element('structureBook').addEventListener('close', () => {
    if (!ws.open) return
    refreshPreview()
    refreshWorkshop()
  })
  window.addEventListener('resize', () => {
    if (ws.open) requestAnimationFrame(frameSelection)
  })
  syncRail()
}
