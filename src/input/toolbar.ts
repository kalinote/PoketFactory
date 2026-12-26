import { visibleMachine } from '@/ui/space/target'
import { panelAt, cellId } from '@/world/space/geometry'
import { switchLevel, workshop } from '@/ui/space/state'
import { game } from '@/app/session'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { selectConstruction } from '@/ui/space/workshop'
import { catalog, isSiteTool, isTool } from '@/data/tools'
import { element } from '@/ui/dom'
import { bindIcons } from '@/ui/icons'
import { ui } from '@/ui/state'
import { selectTool, setCatalog, renderSubMenu, renderFavorites } from '@/ui/toolbar'
import { nextTask, frameSite, hubBounds } from '@/ui/guidance'
import { getBuildingAt } from '@/world/grid'
import { showToast, updateHUD } from '@/ui/hud'

export function openPrimaryMenuCat(cat: string) {
  ensureAudio()
  if (cat === 'pan' || cat === 'demolish') selectTool(cat)
  else {
    selectTool('pan')
    ui.activeMenuCat = cat
    setCatalog(true)
  }
  sfxRotate()
}
export function closeMenus() {
  const open = !element('systemMenu').hidden || !element('catalog').hidden || !element('taskDrawer').hidden
  element('taskDrawer').hidden = true
  element('orderBar').setAttribute('aria-expanded', 'false')
  element('systemMenu').hidden = true
  element('menuToggle').setAttribute('aria-expanded', 'false')
  setCatalog(false)
  return open
}
export function copyBuilding() {
  const at = ui.selectedCell ?? ui.hoverTile ?? workshop.focus
  if (!at) return
  const { x, y } = at
  const view = visibleMachine(x, y)
  const b = view && getBuildingAt(view, x, y)
  if (!b) {
    const hit =
      workshop.open && workshop.hit && workshop.focus
        ? workshop.candidates.length === 1
          ? { cell: cellId(workshop.focus.x, workshop.focus.y, workshop.z), dir: workshop.dir }
          : undefined
        : workshop.hover
    if (hit) {
      const panel = panelAt(game.world.space, hit.cell, hit.dir)
      if (panel) selectConstruction(panel.dir === 5 ? 'floor' : panel.dir === 4 ? 'roof' : 'wall', panel)
    } else if (game.world.space.posts.has(cellId(x, y, game.world.level))) selectConstruction('post')
    return
  }
  if (!isTool(b.type)) return showToast('旧版设备无法复制，可在指南查看替代搭法')
  game.runtime.placeDir = b.dir
  selectTool(b.type)
  updateHUD()
}
export function bindUiToolbar() {
  bindIcons()
  renderFavorites()
  const menu = element('systemMenu')
  const toggle = element('menuToggle')
  toggle.onclick = () => {
    const open = menu.hidden
    closeMenus()
    menu.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
  }
  menu.onclick = (e) => {
    if (e.target instanceof Element && !e.target.closest('.zoom')) closeMenus()
  }
  document.addEventListener('pointerdown', (e) => {
    if (!(e.target instanceof Element)) return
    if (!e.target.closest('#systemMenu,#menuToggle,#catalog,#allTools,#orderBar,#taskDrawer')) closeMenus()
  })
  element('allTools').onclick = () => {
    const open = element('catalog').hidden
    closeMenus()
    if (open) openPrimaryMenuCat(catalog[ui.activeMenuCat] ? ui.activeMenuCat : 'prod')
  }
  element('categories').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    const buttons = Array.from(element('categories').querySelectorAll('button'))
    const index = buttons.indexOf(e.target as HTMLButtonElement)
    if (index < 0) return
    e.preventDefault()
    e.stopPropagation()
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? buttons.length - 1
          : (index + (e.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length
    buttons[next]?.click()
    buttons[next]?.focus({ preventScroll: true })
  })
  element('closeCatalog').onclick = () => setCatalog(false)
  element('dock').addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return
    const button = e.target.closest('button')
    if (!button) return
    const { tool, cat, site } = button.dataset
    if (site && isSiteTool(site)) {
      ensureAudio()
      selectConstruction(site)
      sfxRotate()
      return
    }
    if (tool && isTool(tool)) {
      ensureAudio()
      selectTool(ui.activeTool === tool ? 'pan' : tool)
      sfxRotate()
    } else if (cat === 'demolish' || cat === 'pan') openPrimaryMenuCat(ui.activeTool === cat ? 'pan' : cat)
    else if (cat && catalog[cat]) {
      ui.activeMenuCat = cat
      renderSubMenu(cat)
    }
  })
  element('orderBar').onclick = () => {
    const open = element('taskDrawer').hidden
    closeMenus()
    element('taskDrawer').hidden = !open
    element('orderBar').setAttribute('aria-expanded', String(open))
    updateHUD()
  }
  element('track').onclick = followTask
  element('copyTool').onclick = copyBuilding
}

function followTask() {
  switchLevel(0, true)
  const next = nextTask()
  if (!next) return
  selectTool(next.tool)
  ui.targetTile = next.at ?? null
  if (next.at) {
    const zoom = frameSite([...hubBounds(), next.at], 1.35)
    // Keep the selected cell tappable even when the mine is far from the hub.
    if (next.tool !== 'belt' && zoom && zoom < 0.86) frameSite([next.at], 1.22)
    if (next.tool === 'belt') {
      const mine = getBuildingAt(game, next.at.x, next.at.y)
      if (mine) game.runtime.placeDir = mine.dir
    }
    if (next.tool === 'miner') {
      const { x, y } = game.world.hubOrigin
      const dx = x + 1.5 - next.at.x,
        dy = y + 1.5 - next.at.y
      game.runtime.placeDir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0
    }
  }
  updateHUD()
}
