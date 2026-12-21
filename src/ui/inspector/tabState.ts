import { game } from '@/app/session'
import { isPipeType, isThermalChamber } from '@/buildings/kinds'
import { countBuildingPortFilters } from '@/buildings/ports'
import { isTank } from '@/buildings/tanks'
import type { BuildingId } from '@/data/buildings'
import { element } from '@/ui/dom'
import { ui } from '@/ui/state'

export function hasObserveView(type: BuildingId) {
  return !!type && type !== 'solar' && type !== 'relay' && type !== 'terminal'
}

export function hasPortConfig(type: BuildingId) {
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

export function syncInspectorTabUI(hasBuilding: boolean, canObs = true, canPorts = false) {
  const tabsEl = element('inspTabs')
  const infoPane = element('inspInfoPane')
  const portsPane = element('inspPortsPane')
  const obsPane = element('tankObservePane')
  const statsPane = element('inspStatsPane')
  const btnInfo = element('inspTabInfo', 'button')
  const btnPorts = element('inspTabPorts', 'button')
  const btnObs = element('inspTabObserve', 'button')
  const btnStats = element('inspTabStats', 'button')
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
  if (!canPorts && ui.inspectorTab === 'ports') ui.inspectorTab = 'info'
  if (!canObs && ui.inspectorTab === 'observe') ui.inspectorTab = 'info'
  const isPorts = ui.inspectorTab === 'ports'
  const isObs = ui.inspectorTab === 'observe'
  const isStats = ui.inspectorTab === 'stats'
  infoPane.classList.toggle('hidden', isPorts || isObs || isStats)
  if (portsPane) portsPane.classList.toggle('show', isPorts)
  obsPane.classList.toggle('show', isObs)
  if (statsPane) statsPane.classList.toggle('show', isStats)
  if (btnInfo) btnInfo.classList.toggle('active', !isPorts && !isObs && !isStats)
  if (btnPorts) btnPorts.classList.toggle('active', isPorts)
  if (btnObs) btnObs.classList.toggle('active', isObs)
  if (btnStats) btnStats.classList.toggle('active', isStats)
}
