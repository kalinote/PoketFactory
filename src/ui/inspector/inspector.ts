import { leaveInspection } from '@/ui/space/target'
import { game } from '@/app/session'
import { sfxRotate } from '@/audio/effects'
import { isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { turnBuilding } from '@/world/space/reconfigure'
import { canRotate } from '@/buildings/rotation'
import { BUILDING_NAMES, COSTS } from '@/data/buildings'
import { saveGame } from '@/persistence/local'
import { clampCamera, releaseInspectorOffset, ensureSelectedVisibleAboveInspector } from '@/rendering/camera'
import { element } from '@/ui/dom'
import { updateHUD } from '@/ui/hud'
import { renderBuildingStatsChart } from '@/ui/inspector/chart'
import { renderObservation } from '@/ui/inspector/observation'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { hasObserveView, hasPortConfig, syncInspectorTabUI } from '@/ui/inspector/tabState'
import { updateTerrainInspector } from '@/ui/inspector/terrain'
import { renderPortsTabView } from '@/ui/ports/diagram'
import { ui } from '@/ui/state'
import { getBuildingAt } from '@/world/grid'
import { demolishAt } from '@/world/placement'
import { isActuator } from '@/simulation/fluid/control'
import { addRetrofit } from './controls/retrofit'
import { addMembraneControls, addRotorControls } from './controls/stages'
import { addAutomation, addFlowMode } from './controls/automation'
import { addChamberControls, addChamberExtControls } from './controls/chamber'
import {
  addContainerControls,
  addHeatExchangerControls,
  addTankControls,
  addTankExtControls,
  addValveControls,
} from './controls/fluids'
import {
  addBottlerControls,
  addMergerControls,
  addPackerControls,
  addStorageControls,
} from './controls/logistics'
import {
  addAssemblerControls,
  addCasterControls,
  addCellControls,
  addElectricalControls,
  addGasSepControls,
  addIntakeControls,
} from './controls/process'

export function updateInspector() {
  if (ui.inUpdateInspector) return
  ui.inUpdateInspector = true
  try {
    updateInspectorImpl()
  } finally {
    ui.inUpdateInspector = false
  }
}

function updateInspectorImpl() {
  const bar = element('inspectorBar')
  bar.classList.toggle('machine', !!ui.selectedCell)
  bar.classList.remove('membrane-detail')
  if (!ui.selectedCell) {
    leaveInspection()
    releaseInspectorOffset()
    bar.classList.remove('compact')
    ui.lastVisibleSelection = ''
  }
  if (!ui.selectedCell && ui.selectedTerrain) {
    syncInspectorTabUI(false)
    updateTerrainInspector(ui.selectedTerrain.x, ui.selectedTerrain.y, updateInspector)
    return
  }
  if (!ui.selectedCell) {
    bar.classList.remove('show')
    ui.lastVisibleSelection = ''
    clampCamera()
    return
  }
  ui.selectedTerrain = null
  const { x, y } = ui.selectedCell
  const b = getBuildingAt(game, x, y)
  if (!b) {
    ui.selectedCell = null
    bar.classList.remove('show')
    return
  }

  ui.buildPreview = null
  bar.classList.add('show')
  bar.classList.toggle('membrane-detail', b.type === 'membrane')
  const canObs = hasObserveView(b.type)
  const canPorts = hasPortConfig(b.type)

  const curKey = `${ui.selectedCell.x},${ui.selectedCell.y}`
  if (curKey !== ui.lastVisibleSelection) {
    ui.lastVisibleSelection = curKey
    ui.inspectorTab = 'info'
    bar.classList.add('compact')
    element('params').textContent = '设备参数'
    requestAnimationFrame(() => ensureSelectedVisibleAboveInspector())
  }
  syncInspectorTabUI(true, canObs, canPorts)
  if (canPorts && ui.inspectorTab === 'ports') {
    renderPortsTabView(x, y, b, true)
    requestAnimationFrame(() => ensureSelectedVisibleAboveInspector())
  } else if (canObs && ui.inspectorTab === 'observe') {
    requestAnimationFrame(() => {
      renderObservation(0)
      ensureSelectedVisibleAboveInspector()
    })
  } else if (ui.inspectorTab === 'stats') {
    requestAnimationFrame(() => {
      renderBuildingStatsChart(true)
      ensureSelectedVisibleAboveInspector()
    })
  }
  element('inspName').textContent = BUILDING_NAMES[b.type]
  element('inspCoord').textContent = `(${x + 1}, ${y + 1})`
  ui.storageLastSig = ''
  ui.portSignature = ''
  ui.beltItemLastSig = ''
  updateInspectorStatusOnly()

  const controls = element('inspControls')
  controls.innerHTML = ''
  if (b.missing?.length) {
    const label = document.createElement('span')
    label.textContent = '缺失内容 · ' + b.missing.join('、')
    label.style.overflowWrap = 'anywhere'
    controls.appendChild(label)
    if (b.type !== 'placeholder') {
      const clear = document.createElement('button')
      clear.className = 'mini-btn'
      clear.textContent = '清除占位标记'
      clear.onclick = () => {
        delete b.missing
        saveGame(game)
        updateInspector()
      }
      controls.appendChild(clear)
    }
  }

  if (canRotate(b)) {
    const rotBtn = document.createElement('button')
    rotBtn.className = 'mini-btn'
    rotBtn.textContent = '旋转 ↻'
    rotBtn.addEventListener('click', () => {
      if (!turnBuilding(game, b)) return
      game.runtime.placeDir = b.dir
      sfxRotate()
      saveGame(game)
      updateHUD()
      updateInspector()
    })
    controls.appendChild(rotBtn)
  }

  const view = { x, y, controls, refresh: updateInspector }
  if (b.type === 'cell' || b.type === 'electrolyzer') addElectricalControls(b, view)
  if (b.type === 'cell') addCellControls(b, view)
  if (b.type === 'intake') addIntakeControls(b, view)
  if ((b.type === 'vent' || b.type === 'intake') && game.world.atmosphere.map.layers === 2) {
    const high = document.createElement('button')
    high.className = 'mini-btn' + (b.highPort ? ' selected' : '')
    high.textContent = b.highPort ? '风口 · 上层' : '风口 · 近地层'
    high.setAttribute('aria-pressed', String(!!b.highPort))
    high.onclick = () => {
      b.highPort = !b.highPort
      saveGame(game)
      updateInspector()
    }
    controls.appendChild(high)
  }
  if (b.type === 'intake' || b.type === 'furnace' || b.type === 'vent') {
    const air = document.createElement('button')
    air.className = 'mini-btn'
    air.textContent = '查看空气图层'
    air.onclick = () => element('btnAirView', 'button').click()
    controls.appendChild(air)
  }
  if (b.type === 'heat_exchanger') addHeatExchangerControls(b, view)
  if (b.type === 'membrane') addMembraneControls(b, view)
  if ((b.type === 'turbine' || b.type === 'hydro_turbine') && !b.legacy) addRotorControls(b, view)
  if ((b.type === 'regulator' && b.legacy) || b.type === 'heat_exchanger') addFlowMode(b, view)
  if (b.type === 'valve' && !b.control) addValveControls(b, view)
  if (isActuator(b)) addAutomation(b, view)
  if (isTankBuilding(b)) addTankControls(b, view)
  if (b.type === 'tank_ext') addTankExtControls(b, view)
  if (isContainer(b)) addContainerControls(b, view)
  if (b.type === 'storage') addStorageControls(b, view)
  if (isChamber(b)) addChamberControls(b, view)
  if (b.type === 'chamber_ext') addChamberExtControls(b, view)
  if (b.type === 'gas_sep') addGasSepControls(b, view)
  if (b.type === 'packer') addPackerControls(b, view)
  if (b.type === 'bottler') addBottlerControls(b, view)
  if (b.type === 'merger') addMergerControls(b, view)
  if (b.type === 'caster') addCasterControls(b, view)
  if (b.type === 'assembler') addAssemblerControls(b, view)

  if (b.legacy) addRetrofit(b, view)
  const delBtn = document.createElement('button')
  delBtn.className = 'mini-btn danger'
  delBtn.textContent = game.runtime.creativeMode ? '拆除' : `拆除 +$${COSTS[b.type]}`
  delBtn.addEventListener('click', () => {
    demolishAt(game, x, y)
    ui.selectedCell = null
    updateInspector()
  })
  controls.appendChild(delBtn)
}
