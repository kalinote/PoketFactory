import { contactFace, refreshChem } from './chemistry'
import { measureReactions } from '@/simulation/space/reactionMeter'
import { inserts } from '@/data/interfaces'
import { feed } from './materials'
import { game } from '@/app/session'
import { drainAt } from '@/simulation/space/ports'
import { sfxRotate } from '@/audio/effects'
import type { Position } from '@/core/types/building'
import type { Face, Fitting, Plate, Panel } from '@/core/types/space'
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
import { selectTool, setCatalog } from '../toolbar'
import { editing, previewEdit, submitEdit, undoEdit } from './editor'
import { primary, refreshWorkshop } from './panel'
import { isSiteTool, siteTools, type SiteTool } from '@/data/tools'
import { wire } from '../wiring'
import { showSpill } from './hydraulics'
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
  discardStroke,
} from './state'

import { terrainColumn, pickFaces, type FaceHit } from '@/world/space/surface'
import { rectangle } from '@/world/space/plan'
import { canvas } from '@/rendering/surface'

import { setMeter, updateInlets } from './process'
function show() {
  if (!ws.sheet) restoreOffset()
  ws.changed = true
  refreshWorkshop()
}
export function frameSelection() {
  if (!ws.open || !ws.focus) return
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
  const flow = element('zFlow')
  const sheet = !flow.hidden
    ? flow.getBoundingClientRect()
    : body.hidden
      ? null
      : body.getBoundingClientRect()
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
  if ((ws.sheet || !flow.hidden) && ws.page !== 'section' && (before.x !== cam.x || before.y !== cam.y)) {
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
    (ws.open && ws.page === 'edit') ||
    !w.space.panels.size
  )
    return
  const { fx, fy } = offset(p, event)
  const matches = pickFaces(w, p.x, p.y, fx, fy, ws.reveal, 0.23, ws.follow)
  if (matches.length === 1) ws.hover = matches[0]!
}
function inspect(p: Position, event?: PointerEvent, level = game.world.level) {
  const w = game.world
  const c = terrainColumn(w, p.x, p.y, ws.follow, ws.reveal)
  const { fx, fy } = offset(p, event)
  const distances = [fy, 1 - fx, 1 - fy, fx]
  ws.edge = distances.indexOf(Math.min(...distances)) as Face
  // Navigating from a machine or power grid keeps the equipment in
  // focus. A roof covering it belongs to another elevation.
  const device = !event && buildingAt(w, cellId(p.x, p.y, level))
  ws.candidates = device ? [] : pickFaces(w, p.x, p.y, fx, fy, ws.reveal, 0.23, ws.follow)
  ws.focus = { x: p.x, y: p.y }
  ws.z = device
    ? level
    : c.cut || !ws.follow
      ? w.level
      : heightOf(c.liquid >= 0 ? c.liquid : (c.drop ?? c.floor))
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
  // Opening the site inspector leaves a projected device’s temporary layer.
  // Retain its real elevation for the gauge, even under a liquid surface.
  const level = game.world.level
  open()
  if (ws.page === 'section') {
    ws.focus = p
    ws.z = game.world.level
  } else inspect(p, event, level)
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
  if (p) previewEdit(p.start, p.end, p.trace)
}
function change(z: number, follow = false) {
  if (switchLevel(z, follow)) {
    sfxRotate()
    if (ws.page === 'edit' && !isSiteTool(ws.tool)) ws.page = 'inspect'
    if (ws.page === 'inspect' && ws.open && ws.focus) inspect(ws.focus)
    if (ws.page === 'section') ws.z = z
    show()
  }
}

/** Catalog tools are armed independently of a map selection. The ordinary
 * placement/drag tool is cleared first so only one pointer handler can commit. */
export function selectConstruction(tool: SiteTool, sample?: Panel) {
  const same = editing() && ws.tool === tool
  selectTool('pan')
  if (same && !sample) return
  open()
  ui.activeMenuCat = siteTools[tool].group
  ws.page = 'edit'
  ws.focus = ws.hover = null
  ws.hit = false
  ws.tool = tool
  ws.toHeight = false
  ws.fixedPlane = !!sample
  ws.layers = 1
  ws.z = game.world.level
  ws.target = Math.max(game.world.space.minZ, ws.z - 1)
  ws.dir =
    tool === 'wall' && sample && sample.dir < 4 ? sample.dir : tool === 'wall' ? 0 : tool === 'roof' ? 4 : 5
  if (sample) {
    ws.material = sample.material
    ws.thickness = sample.thickness
    ws.z = heightOf(sample.cell)
  }
  show()
}

function start(tool: 'panel' | 'remove' | 'pour') {
  if (!ws.focus) return
  const panel = ws.hit && panelAt(game.world.space, selectedId(), ws.dir)
  if (tool !== 'pour' && !panel) return
  ws.page = 'edit'
  ws.tool = tool
  ws.sheet = null
  if (tool === 'panel' && panel) {
    ws.material = panel.material
    ws.thickness = panel.thickness
    ws.opening = panel.opening
    ws.fitting = panel.fitting === 'wall' ? 'inlet' : panel.fitting
    ws.porosity = panel.porosity
    ws.pore = panel.pore
    ws.span = panel.span ?? 0
    ws.height = panel.height
    if (panel.fitting !== 'wall') ws.sheet = 'params'
  } else if (tool === 'pour') ws.sheet = 'params'
  previewEdit(ws.focus, ws.focus)
  show()
  frameSelection()
}
export function showSection() {
  if (!ws.open) toggle()
  if (ws.page !== 'section') section()
}
function section() {
  if (!ws.focus) return
  const point = ws.focus
  const w = game.world
  ws.origin = { ...cam, level: w.level, follow: ws.follow, point }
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
  switchLevel(o.level, o.follow)
  Object.assign(cam, { x: o.x, y: o.y, zoom: o.zoom })
  updateZoomLabel()
  inspect(o.point)
  show()
}
export function cancelEdit() {
  discardStroke()
  if (!isSiteTool(ws.tool)) {
    ws.page = 'inspect'
    if (ws.focus) inspect(ws.focus)
  }
  show()
}

export function back() {
  if (!element('zScale').hidden) return hideScale()
  if (ws.sheet) {
    const focus = element('zBody').contains(document.activeElement)
    ws.sheet = null
    show()
    if (focus) element('zTarget').focus({ preventScroll: true })
    return
  }
  if (ws.page === 'section') returnFromSlice()
  else if (ws.preview && !isSiteTool(ws.tool)) cancelEdit()
  else closeWorkshop()
}

export function confirmJob() {
  if (ws.page === 'section') return returnFromSlice()
  if (ws.page === 'inspect') return action(primary())
  const { tool, z, dir } = ws
  if (!submitEdit()) {
    if (ws.preview?.error) releaseTime()
    refreshWorkshop()
    return
  }
  ws.sheet = null
  releaseTime()
  if (!isSiteTool(tool)) {
    ws.page = 'inspect'
    if (ws.focus) {
      const id = cellId(ws.focus.x, ws.focus.y, z)
      if (tool === 'panel' && panelAt(game.world.space, id, dir)) choose({ cell: id, dir })
      else inspect(ws.focus)
    }
  } else ws.focus = null
  show()
}
function rotateWall() {
  if (ws.tool !== 'wall' || !editing() || ui.isPointerDown) return
  ws.dir = ((ws.dir + 1) % 4) as Face
  if (ws.preview?.trace) discardStroke()
  else refreshPreview()
  sfxRotate()
  show()
}
function action(key: string) {
  if (key === 'locateChem') {
    const face = contactFace(
      selectedId(),
      document.querySelector<HTMLButtonElement>('[data-act="locateChem"]')!.dataset.reason ?? '',
    )
    if (face) {
      change(heightOf(face.cell))
      choose(face)
      show()
      frameSelection()
    }
    return
  }
  if (key === 'chemMeter' || key === 'chemStop') {
    const prev = document.querySelector<HTMLSelectElement>('#zRoute')?.value
    if (key === 'chemStop') game.world.space.chemistry = undefined
    else measureReactions(game, selectedId())
    ws.undo = null
    show()
    const route = document.querySelector<HTMLSelectElement>('#zRoute')
    if (route && prev) {
      route.value = prev
      refreshChem(selectedId())
    }
    game.emit({ type: 'save' })
    return
  }
  if (key === 'measureFlow') {
    const p = panelAt(game.world.space, selectedId(), ws.dir)
    if (!p) return
    choose({ cell: p.cell, dir: p.dir })
    ws.sheet = 'probe'
    show()
    const details = document.querySelector<HTMLDetailsElement>('#zProcess')
    if (details) details.open = true
    frameSelection()
    return
  }
  if (key === 'meter' || key === 'stopMeter') {
    const reason = setMeter(selectedId(), key === 'stopMeter')
    if (reason) return showToast(reason)
    show()
    return
  }
  if (key === 'close') return closeWorkshop()
  if (key.startsWith('face')) {
    const hit = ws.candidates[Number(key.slice(4))]
    if (hit) choose(hit)
  } else if (key === 'section') return section()
  else if (key === 'wire') {
    const p = panelAt(game.world.space, selectedId(), ws.dir)
    if (p?.fitting === 'valve' || p?.fitting === 'heat') wire(p, siteOf(p.cell), show)
    return
  } else if (key === 'sill') {
    const site = showSpill(selectedId())
    if (!site) return
    change(site.pos.z)
    ws.focus = { x: site.pos.x, y: site.pos.y }
    ws.dir = site.sill.dir
    ws.hit = !!panelAt(game.world.space, site.sill.from, ws.dir)
    if (ws.page === 'section') ws.axis = ws.dir === 0 || ws.dir === 2 ? 'y' : 'x'
    else ws.sheet = null
    showToast('最低溢流处 · ' + site.address)
  } else if (key === 'probe') {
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
  } else if (key === 'panel' || key === 'remove' || key === 'pour') return start(key)
  else if (key === 'heightMode') {
    ws.toHeight = !ws.toHeight
    refreshPreview()
  }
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
  const { act, go, dir, plane } = b.dataset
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
        if (ws.tool === 'remove') return
        ws.sheet = 'params'
      } else ws.sheet = 'menu'
      break
    case 'zSpin':
      return rotateWall()
    case 'zInventory':
      ws.sheet = null
      show()
      setCatalog(true)
      return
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
        if (ws.focus && !editing()) inspect(ws.focus)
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
  if (el instanceof HTMLInputElement && el.id === 'zGoalMol') return
  if (el instanceof HTMLSelectElement) {
    if (el.id === 'zRoute') return refreshChem(selectedId())
    if (el.id === 'zProduct' || el.id === 'zReturn') return updateInlets(selectedId())
    if (el.id === 'zReturnInlet') return
    if (el.id === 'zLiquid') {
      ws.feed = el.value
      ws.temperature = Number(feed().temp.toFixed(2))
    }
    if (el.id === 'zMaterial') ws.material = el.value as Plate
    if (el.id === 'zFitting') {
      ws.fitting = el.value as Fitting
      if (ws.fitting === 'charge') {
        ws.opening = 1
        ws.span = 0
      }
      const insert = inserts[ws.fitting]
      if (ws.fitting === 'spill' || insert?.raised) {
        ws.height = insert?.raised ? 0.05 : 0
        ws.span = 0
      }
      ws.pore = insert?.pore
      ws.porosity = insert?.porosity
      if (insert && ws.dir < 4) {
        ws.span = insert.pore ? 1 : 0.25
        ws.height = insert.pore ? 0.5 : 0.875
      }
      if (
        ws.fitting === 'valve' &&
        ws.dir < 4 &&
        !ws.span &&
        panelAt(game.world.space, selectedId(), ws.dir)?.fitting === 'wall'
      ) {
        ws.height = 0.5
        ws.span = 1
      }
    }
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
    if (el.id === 'zPlane') {
      ws.z = Math.floor(n)
      ws.fixedPlane = true
    }
    if (el.id === 'zLayers' || el.id === 'zRange') {
      ws.layers = Math.floor(n)
      const link = document.querySelector<HTMLInputElement>(el.id === 'zRange' ? '#zLayers' : '#zRange')
      if (link) link.value = String(ws.layers)
    }
    if (el.id === 'zPore') ws.pore = n
    if (el.id === 'zPorosity') ws.porosity = n / 100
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
  if (editing() && (k === 'e' || k === 'r')) rotateWall()
  else if (k === 'pageup') change(game.world.level + 1)
  else if (k === 'pagedown') change(game.world.level - 1)
  else if (k === 'home') change(0, true)
  else if (k === 'z') toggle()
  else if (k === 'g' && !ws.preview && ws.page !== 'section') action('reveal')
  else if (k === 'escape' && (ws.open || !element('zScale').hidden)) back()
  else if (k === 'enter' && editing() && !ui.isPointerDown && ws.preview && !ws.sheet) confirmJob()
  else return false
  e.preventDefault()
  return true
}
function scale() {
  const ruler = element('zScale')
  if (!ruler.hidden) return hideScale()
  const s = game.world.space
  const values = []
  for (let z = s.maxZ; z >= s.minZ; z--) {
    if (!z) values.push('<button data-level="surface" title="跟随地面 · Home">地貌</button>')
    values.push(
      '<button data-level="' +
        z +
        '">' +
        (z === 0 ? 'Z0' : z > 0 ? '＋' + z + ' 层' : '−' + -z + ' 层') +
        '</button>',
    )
  }
  ruler.innerHTML = values.join('')
  ruler.hidden = false
  element('zHome').setAttribute('aria-expanded', 'true')
  syncRail()
  const active = ruler.querySelector<HTMLElement>('[aria-pressed="true"]')!
  ruler.scrollTop = active.offsetTop - (ruler.clientHeight - active.offsetHeight) / 2
}
export function bindWorkshop() {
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
    const level = e.target.dataset.level
    change(level === 'surface' ? 0 : Number(level), level === 'surface')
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
