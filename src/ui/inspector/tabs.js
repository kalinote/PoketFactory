import { countBuildingPortFilters } from '@/buildings/ports'
import { ensureSelectedVisibleAboveInspector } from '@/rendering/camera'
import { game } from '@/app/session'
import { isPipeType, isThermalChamber } from '@/buildings/kinds'
import { isTank } from '@/buildings/tanks'
import { renderBuildingStatsChart } from '@/ui/inspector/chart'
import { renderPortsTabView } from '@/ui/ports/diagram'
import { renderTankObserveView } from '@/ui/inspector/observeTank'
import { sfxRotate } from '@/audio/effects'
import { ui } from '@/ui/state'

export function hasObserveView(type) {
  return !!type && type !== 'solar' && type !== 'relay' && type !== 'terminal'
}

export function hasPortConfig(type) {
  return (
    !!type &&
    (isThermalChamber(type) ||
      type === 'chamber_ext' ||
      isTank(type) ||
      type === 'tank_ext' ||
      type === 'gas_sep' ||
      type === 'electrolyzer' ||
      type === 'storage' ||
      isPipeType(type) ||
      type === 'heat_pipe' ||
      type === 'heat_exchanger')
  )
}

export function syncInspectorTabUI(hasBuilding, canObs = true, canPorts = false) {
  const tabsEl = document.getElementById('inspTabs')
  const infoPane = document.getElementById('inspInfoPane')
  const portsPane = document.getElementById('inspPortsPane')
  const obsPane = document.getElementById('tankObservePane')
  const statsPane = document.getElementById('inspStatsPane')
  const btnInfo = document.getElementById('inspTabInfo')
  const btnPorts = document.getElementById('inspTabPorts')
  const btnObs = document.getElementById('inspTabObserve')
  const btnStats = document.getElementById('inspTabStats')
  if (!tabsEl || !infoPane || !obsPane) return
  if (!hasBuilding) {
    tabsEl.classList.remove('show')
    infoPane.classList.remove('hidden')
    if (portsPane) portsPane.classList.remove('show')
    obsPane.classList.remove('show')
    if (statsPane) statsPane.classList.remove('show')
    return
  }
  tabsEl.classList.add('show')
  if (btnPorts) {
    btnPorts.style.display = canPorts ? '' : 'none'
    if (canPorts) {
      const selB = ui.selectedCell ? game.world.grid[ui.selectedCell.y]?.[ui.selectedCell.x] : null
      const fCnt = selB ? countBuildingPortFilters(selB) : 0
      btnPorts.textContent = fCnt > 0 ? `🔌 接口 · ${fCnt}滤` : '🔌 接口'
    }
  }
  if (btnObs) btnObs.style.display = canObs ? '' : 'none'
  if (!canPorts && ui.tankInspTab === 'ports') ui.tankInspTab = 'info'
  if (!canObs && ui.tankInspTab === 'observe') ui.tankInspTab = 'info'
  const isPorts = ui.tankInspTab === 'ports'
  const isObs = ui.tankInspTab === 'observe'
  const isStats = ui.tankInspTab === 'stats'
  infoPane.classList.toggle('hidden', isPorts || isObs || isStats)
  if (portsPane) portsPane.classList.toggle('show', isPorts)
  obsPane.classList.toggle('show', isObs)
  if (statsPane) statsPane.classList.toggle('show', isStats)
  if (btnInfo) btnInfo.classList.toggle('active', !isPorts && !isObs && !isStats)
  if (btnPorts) btnPorts.classList.toggle('active', isPorts)
  if (btnObs) btnObs.classList.toggle('active', isObs)
  if (btnStats) btnStats.classList.toggle('active', isStats)
}
export function bindUiInspectorTabs() {
  document.getElementById('inspTabInfo')?.addEventListener('click', () => {
    ui.tankInspTab = 'info'
    sfxRotate()
    const b = ui.selectedCell ? game.world.grid[ui.selectedCell.y]?.[ui.selectedCell.x] : null
    syncInspectorTabUI(!!b, b ? hasObserveView(b.type) : false, b ? hasPortConfig(b.type) : false)
  })

  document.getElementById('inspTabPorts')?.addEventListener('click', () => {
    ui.tankInspTab = 'ports'
    sfxRotate()
    const b = ui.selectedCell ? game.world.grid[ui.selectedCell.y]?.[ui.selectedCell.x] : null
    syncInspectorTabUI(!!b, b ? hasObserveView(b.type) : false, b ? hasPortConfig(b.type) : false)
    if (b && ui.selectedCell) renderPortsTabView(ui.selectedCell.x, ui.selectedCell.y, b, true)
    requestAnimationFrame(() => ensureSelectedVisibleAboveInspector())
  })

  document.getElementById('inspTabObserve')?.addEventListener('click', () => {
    ui.tankInspTab = 'observe'
    sfxRotate()
    const b = ui.selectedCell ? game.world.grid[ui.selectedCell.y]?.[ui.selectedCell.x] : null
    syncInspectorTabUI(!!b, b ? hasObserveView(b.type) : false, b ? hasPortConfig(b.type) : false)
    renderTankObserveView(0)
    requestAnimationFrame(() => ensureSelectedVisibleAboveInspector())
  })

  document.getElementById('inspTabStats')?.addEventListener('click', () => {
    ui.tankInspTab = 'stats'
    sfxRotate()
    const b = ui.selectedCell ? game.world.grid[ui.selectedCell.y]?.[ui.selectedCell.x] : null
    syncInspectorTabUI(!!b, b ? hasObserveView(b.type) : false, b ? hasPortConfig(b.type) : false)
    renderBuildingStatsChart(true)
    requestAnimationFrame(() => ensureSelectedVisibleAboveInspector())
  })
}
