import { game } from '@/app/session'
import { sfxRotate } from '@/audio/effects'
import { ensureSelectedVisibleAboveInspector } from '@/rendering/camera'
import { element } from '@/ui/dom'
import { renderBuildingStatsChart } from '@/ui/inspector/chart'
import { renderTankObserveView } from '@/ui/inspector/observeTank'
import { renderPortsTabView } from '@/ui/ports/diagram'
import { ui } from '@/ui/state'

import { hasObserveView, hasPortConfig, syncInspectorTabUI } from '@/ui/inspector/tabState'
import { getBuildingAt } from '@/world/grid'
export function bindUiInspectorTabs() {
  const tabs = {
    info: element('inspTabInfo', 'button'),
    ports: element('inspTabPorts', 'button'),
    observe: element('inspTabObserve', 'button'),
    stats: element('inspTabStats', 'button'),
  }
  for (const [tab, button] of Object.entries(tabs)) {
    button.addEventListener('click', () => {
      ui.tankInspTab = tab
      sfxRotate()
      const pos = ui.selectedCell
      const building = pos && getBuildingAt(game, pos.x, pos.y)
      syncInspectorTabUI(
        !!building,
        !!building && hasObserveView(building.type),
        !!building && hasPortConfig(building.type),
      )
      if (tab === 'ports' && pos && building) renderPortsTabView(pos.x, pos.y, building, true)
      if (tab === 'observe') renderTankObserveView(0)
      if (tab === 'stats') renderBuildingStatsChart(true)
      requestAnimationFrame(ensureSelectedVisibleAboveInspector)
    })
  }
}
