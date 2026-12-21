import { game } from '@/app/session'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import type { Position } from '@/core/types/building'
import { COSTS, isBuildingId } from '@/data/buildings'
import { MENU_CATEGORIES, TOOL_HINTS, type Tool } from '@/data/tools'
import { canvas } from '@/rendering/surface'
import { clearBoxSelection } from '@/ui/batch'
import { element } from '@/ui/dom'
import { ui } from '@/ui/state'
import { getBuildingAt, inBounds } from '@/world/grid'
import { evaluatePlacement, hasHoverPreview } from '@/world/placement'

function findCatForTool(tool: Tool) {
  if (tool === 'pan') return 'pan'
  for (const [cat, items] of Object.entries(MENU_CATEGORIES)) {
    if (items.some((it) => it.tool === tool)) return cat
  }
  return null
}

export function renderSubMenu(cat: string) {
  const sub = element('subMenu')
  const items = MENU_CATEGORIES[cat]
  if (!items?.[0]) {
    sub.classList.remove('show')
    sub.innerHTML = ''
    return
  }
  sub.innerHTML = items
    .map(
      (it) => `
          <button class="sub-btn ${ui.activeTool === it.tool ? 'active' : ''}" data-tool="${it.tool}">
            <span class="tool-icon">${it.icon}</span>
            <span class="tool-name">${it.name}</span>
            <span class="tool-cost">${game.runtime.creativeMode ? '免费' : '$' + COSTS[it.tool]}</span>
          </button>
        `,
    )
    .join('')
  sub.classList.add('show')
  sub.querySelectorAll<HTMLButtonElement>('.sub-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ensureAudio()
      const tool = btn.dataset.tool
      if (tool && isBuildingId(tool)) selectTool(tool)
      sfxRotate()
    })
  })
}

export function syncMenuUI() {
  document.querySelectorAll<HTMLButtonElement>('#toolGrid .tool-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cat === ui.activeMenuCat)
  })
  renderSubMenu(ui.activeMenuCat)
}

export function updateCanvasCursor(tile: Position | null = null) {
  if (!canvas) return
  if (ui.activeTool === 'pan') {
    if (ui.isPointerDown && ui.dragMoved) {
      canvas.style.cursor = 'grabbing'
    } else if (tile && inBounds(tile.x, tile.y) && getBuildingAt(game, tile.x, tile.y)) {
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
    const ev = evaluatePlacement(game, tile.x, tile.y, ui.activeTool)
    canvas.style.cursor = ev.ok ? 'crosshair' : 'not-allowed'
  } else {
    canvas.style.cursor = 'crosshair'
  }
}

export function selectTool(tool: Tool) {
  if (tool !== 'demolish') {
    clearBoxSelection()
  }
  if (tool !== 'pan') {
    ui.selectedTerrain = null
  }
  if (!hasHoverPreview(tool)) {
    ui.buildPreview = null
  }
  ui.activeTool = tool
  const cat = findCatForTool(tool)
  if (cat) {
    ui.activeMenuCat = cat
  } else if (tool === 'demolish') {
    ui.activeMenuCat = 'demolish'
    ui.selectedCell = null
  }
  element('dockHint').textContent = TOOL_HINTS[tool] || ''
  syncMenuUI()
  updateCanvasCursor(ui.buildPreview)
}
