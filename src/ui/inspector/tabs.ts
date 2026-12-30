import { wire } from '../wiring'
import { isActuator } from '@/simulation/fluid/control'
import { beginSelection, locate, header } from '../selection'
import { DX, DY } from '@/data/balance'
import { rotate } from '@/core/directions'
import { faceNames } from '@/data/structure'
import { selectTool } from '@/ui/toolbar'
import { updateHUD } from '@/ui/hud'
import { game } from '@/app/session'
import { sfxRotate } from '@/audio/effects'
import { ensureSelectedVisibleAboveInspector } from '@/rendering/camera'
import { element } from '@/ui/dom'
import { renderBuildingStatsChart } from '@/ui/inspector/chart'
import { renderObservation } from '@/ui/inspector/observation'
import { renderPortsTabView } from '@/ui/ports/diagram'
import { ui } from '@/ui/state'

import { hasObserveView, hasPortConfig, syncInspectorTabUI } from '@/ui/inspector/tabState'
import { getBuildingAt } from '@/world/grid'
export function bindUiInspectorTabs() {
  const bar = element('inspectorBar')
  const params = element('params')
  function expand(tab: 'info' | 'ports' = 'info') {
    bar.classList.remove('compact')
    params.textContent = '收起参数'
    tabs[tab].click()
  }
  params.onclick = () => {
    if (bar.classList.contains('compact')) expand()
    else {
      tabs.info.click()
      bar.classList.add('compact')
      params.textContent = '设备参数'
    }
  }
  element('fixIssue').onclick = () => {
    const action = element('fixIssue').dataset.action
    const pos = ui.selectedCell
    if (pos && (action === 'logic' || action === 'outlet')) {
      const b = getBuildingAt(game, pos.x, pos.y)
      if (b && isActuator(b)) wire(b, { ...pos, z: game.world.level }, updateHUD)
      else if (b?.type === 'cell') {
        const dir = /右侧/.test(b.stateTag) ? rotate(b.dir) : b.dir
        const origin = { ...pos, z: game.world.level }
        const dest = { x: pos.x + DX[dir], y: pos.y + DY[dir], z: origin.z }
        const { state, dock } = beginSelection(updateHUD)
        state.marks = [
          { ...origin, label: '电化学槽' },
          { ...dest, bad: true, label: faceNames[dir] + '侧出口' },
        ]
        dock.replaceChildren(header('检查管道与下游容量'))
        locate(dest)
      }
      return
    }
    if (action === 'trace') {
      element('lineTrace', 'button').click()
      return
    }
    if (action === 'air') {
      element('btnAirView', 'button').click()
      return
    }
    if (action === 'terminal' || action === 'solar') {
      const pos = ui.selectedCell
      selectTool(action)
      ui.targetTile = pos
      updateHUD()
    } else if (
      action === 'belt' ||
      action === 'pipe' ||
      action === 'heat_pipe' ||
      action === 'heat_exchanger'
    )
      selectTool(action)
    else if (action === 'info' || action === 'ports') expand(action)
  }
  const tabs = {
    info: element('inspTabInfo', 'button'),
    ports: element('inspTabPorts', 'button'),
    observe: element('inspTabObserve', 'button'),
    stats: element('inspTabStats', 'button'),
  }
  for (const tab of ['info', 'ports', 'observe', 'stats'] as const) {
    const button = tabs[tab]
    button.addEventListener('click', () => {
      ui.inspectorTab = tab
      sfxRotate()
      const pos = ui.selectedCell
      const building = pos && getBuildingAt(game, pos.x, pos.y)
      syncInspectorTabUI(
        !!building,
        !!building && hasObserveView(building.type),
        !!building && hasPortConfig(building.type),
      )
      if (tab === 'ports' && pos && building) renderPortsTabView(pos.x, pos.y, building, true)
      if (tab === 'observe') renderObservation(0)
      if (tab === 'stats') renderBuildingStatsChart(true)
      requestAnimationFrame(ensureSelectedVisibleAboveInspector)
    })
  }
}
