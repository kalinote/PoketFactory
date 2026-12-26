import { placementView, visibleMachine, leaveInspection } from './space/target'
import { canRotate } from '@/buildings/rotation'
import { syncMode, review } from './routes'
import { closeWorkshop, workshop } from './space/state'
import { catalog, siteTools, type SiteTool, isTool } from '@/data/tools'
import { panelPrice } from '@/data/structure'
import { postPrice } from '@/world/space/lines'
import { toolArt } from './space/toolArt'
import { game } from '@/app/session'
import type { Position } from '@/core/types/building'
import { BUILDING_NAMES, COSTS, type BuildingId } from '@/data/buildings'
import { categories, favorites, hints, shortNames, type Tool } from '@/data/tools'
import { clampCamera } from '@/rendering/camera'
import { canvas } from '@/rendering/surface'
import { clearBoxSelection } from '@/ui/batch'
import { element } from '@/ui/dom'
import { buildingIcon } from '@/ui/icons'
import { ui } from '@/ui/state'
import { inBounds } from '@/world/grid'
import { evaluatePlacement, hasHoverPreview } from '@/world/placement'

function tile(tool: BuildingId, quick = false) {
  const name = shortNames[tool] ?? BUILDING_NAMES[tool]
  return `<button data-tool="${tool}" title="${BUILDING_NAMES[tool]} · ${hints[tool] ?? '放置设备'}" class="${ui.activeTool === tool ? 'active' : ''}">${buildingIcon(tool)}<span>${name}</span>${quick ? '' : `<small>${game.runtime.creativeMode ? '免费' : '$' + COSTS[tool]}</small>`}</button>`
}
function siteTile(id: SiteTool) {
  const item = siteTools[id]
  const cost =
    item.group === 'earth'
      ? '$1 / 格'
      : id === 'post'
        ? '$' + postPrice(1) + ' 起'
        : '$' + panelPrice(workshop.material, 'wall', workshop.thickness) + ' / 面'
  const picked = workshop.open && workshop.page === 'edit' && workshop.tool === id
  return `<button data-site="${id}" title="${item.hint}" aria-pressed="${picked}" class="${picked ? 'active' : ''}">${toolArt(id)}<span>${item.name}</span><small>${game.runtime.creativeMode ? '免费' : cost}</small></button>`
}

export function renderSubMenu(cat: string) {
  const group = catalog[cat] ?? catalog.prod!
  const tabs = element('categories')
  if (!tabs.childElementCount)
    tabs.innerHTML = Object.entries(catalog)
      .map(([id, c]) => `<button data-cat="${id}">${c.label}</button>`)
      .join('')
  for (const tab of tabs.querySelectorAll('button')) {
    const active = tab.dataset.cat === cat
    tab.classList.toggle('active', active)
    tab.setAttribute('aria-pressed', String(active))
    if (active) {
      const shift = tab.getBoundingClientRect().left - tabs.getBoundingClientRect().left
      if (shift < 0 || shift + tab.offsetWidth > tabs.clientWidth)
        tabs.scrollLeft += shift - (tabs.clientWidth - tab.offsetWidth) / 2
    }
  }
  const menu = element('subMenu')
  menu.dataset.group = cat
  menu.innerHTML =
    'sites' in group ? group.sites.map(siteTile).join('') : group.items.map((id) => tile(id)).join('')
}
export function setCatalog(open: boolean) {
  element('catalog').hidden = !open
  element('allTools').setAttribute('aria-expanded', String(open))
  if (open) renderSubMenu(ui.activeMenuCat)
}
export function renderFavorites() {
  element('favorites').innerHTML = favorites.map((t) => tile(t, true)).join('')
}
export function syncMenuUI() {
  const tool = ui.activeTool
  const dock = element('dock')
  syncMode()
  dock.dataset.mode = tool
  element('favorites')
    .querySelectorAll('button')
    .forEach((button) => {
      const selected = button.dataset.tool === tool
      button.classList.toggle('active', selected)
      button.setAttribute('aria-pressed', String(selected))
    })
  element('btnQuickRotate').hidden = !hasHoverPreview(tool) || !canRotate({ type: tool })
  if (hasHoverPreview(tool)) {
    const price = game.runtime.creativeMode ? '免费' : '$' + COSTS[tool]
    element('dockHint').textContent = [
      shortNames[tool] ?? BUILDING_NAMES[tool],
      price,
      element('routeMode').hidden ? hints[tool] : undefined,
    ]
      .filter(Boolean)
      .join(' · ')
  } else
    element('dockHint').textContent =
      tool === 'pan' ? '' : workshop.follow ? '点选或框选可见设施' : '点选建筑或板件 · 拖动框选本层'
  if (!element('catalog').hidden) renderSubMenu(ui.activeMenuCat)
}
export function updateCanvasCursor(tile: Position | null = null) {
  if (!canvas) return
  if (ui.activeTool === 'pan') {
    if (ui.isPointerDown && ui.dragMoved) {
      canvas.style.cursor = 'grabbing'
    } else if (tile && inBounds(tile.x, tile.y) && visibleMachine(tile.x, tile.y)) {
      canvas.style.cursor = 'pointer'
    } else {
      canvas.style.cursor = 'default'
    }
    return
  }
  if (ui.activeTool === 'demolish') {
    canvas.style.cursor = 'crosshair'
    return
  }
  if (tile && inBounds(tile.x, tile.y)) {
    const ev = evaluatePlacement(
      placementView(tile.x, tile.y, ui.activeTool, true),
      tile.x,
      tile.y,
      ui.activeTool,
    )
    canvas.style.cursor = ev.ok ? 'crosshair' : 'not-allowed'
  } else {
    canvas.style.cursor = 'crosshair'
  }
}

export function closeAirView() {
  if (!ui.airView) return
  ui.airView = null
  element('zWorkshop').before(element('zRail'))
  element('airView').hidden = true
  clampCamera()
  element('btnAirView').setAttribute('aria-pressed', 'false')
}

export function selectTool(tool: Tool) {
  if (!isTool(tool)) return
  if (workshop.open) closeWorkshop()
  leaveInspection()
  closeAirView()
  if (ui.longPressTimer) clearTimeout(ui.longPressTimer)
  ui.longPressTimer = null
  ui.longPressTile = null
  ui.isPointerDown = false
  ui.pointerId = null
  ui.lastDragTile = null
  clearBoxSelection()
  ui.selectedTerrain = null
  ui.selectedCell = null
  ui.lastVisibleSelection = ''
  element('inspectorBar').classList.remove('show')
  ui.buildPreview = null
  ui.route = null
  review(null)
  element('undoRoute').hidden = true
  ui.targetTile = null
  ui.activeTool = tool
  if (hasHoverPreview(tool)) {
    const entry = Object.entries(categories).find(([, group]) => group.items.includes(tool))
    if (entry) ui.activeMenuCat = entry[0]
  }
  setCatalog(false)
  syncMenuUI()
  updateCanvasCursor()
}
