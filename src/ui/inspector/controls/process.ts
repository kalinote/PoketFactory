import { game } from '@/app/session'
import { sfxDemolish, sfxRotate } from '@/audio/effects'
import { AMBIENT_TEMP, CAST_MOLDS, INTAKE_BASE_RPM, INTAKE_MAX_RPM, INTAKE_MIN_RPM } from '@/data/balance'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { saveGame } from '@/persistence/local'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { createSliderInputControl } from '@/ui/controls/slider'
import { showToast, updateHUD } from '@/ui/hud'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { hasObserveView, hasPortConfig, syncInspectorTabUI } from '@/ui/inspector/tabState'
import { renderPortsTabView } from '@/ui/ports/diagram'
import { ui } from '@/ui/state'

import type { Building } from '@/core/types/building'
import type { ControlContext } from './context'

export function addCellControls(b: Building<'cell'>, { controls, refresh }: ControlContext) {
  const modes = [
    { id: 'auto', label: '⚡ 自动调峰' },
    { id: 'discharge', label: '🔋 强制放电' },
    { id: 'charge', label: '🔌 强制充电' },
  ]
  const curMode = b.cellMode || 'auto'
  for (const m of modes) {
    const mBtn = document.createElement('button')
    mBtn.className = 'mini-btn' + (curMode === m.id ? ' selected' : '')
    mBtn.textContent = m.label
    mBtn.addEventListener('click', () => {
      b.cellMode = m.id
      sfxRotate()
      saveGame(game)
      refresh()
    })
    controls.appendChild(mBtn)
  }
  const clrBtn = document.createElement('button')
  clrBtn.className = 'mini-btn'
  clrBtn.textContent = '🧹 清空槽体'
  clrBtn.addEventListener('click', () => {
    b.anode = []
    b.cathode = []
    b.electrolyte = {}
    b.gasIn = {}
    b.gasOutBuf = {}
    b.liqOutBuf = {}
    b.genKW = 0
    b.smoothKW = 0
    b.chargeKW = 0
    b.smoothChargeKW = 0
    b.pbRxnProg = 0
    b.pbChargeProg = 0
    b.socPct = 0
    b.activeSystemId = null
    recomputePowerGrid(game)
    saveGame(game)
    updateHUD()
    refresh()
  })
  controls.appendChild(clrBtn)
}

export function addIntakeControls(b: Building<'intake'>, { controls, refresh }: ControlContext) {
  const curMode = b.blowMode || 'auto'
  const modeBtn = document.createElement('button')
  modeBtn.className = 'mini-btn' + (curMode === 'env' ? ' selected' : '')
  modeBtn.textContent = curMode === 'env' ? '🌬️ 模式: 纯环境鼓风' : '🌬️ 模式: 自动(满管转环境)'
  modeBtn.title =
    '自动：优先向管道/炉膛供氧，出口无容器或已满时自动向地面吹风加速散热；纯环境鼓风：直接向地面吹风加速温度扩散'
  modeBtn.addEventListener('click', () => {
    b.blowMode = curMode === 'env' ? 'auto' : 'env'
    sfxRotate()
    saveGame(game)
    refresh()
  })
  controls.appendChild(modeBtn)
  const curRpm =
    typeof b.targetRpm === 'number'
      ? Math.round(b.targetRpm)
      : Math.round((typeof b.speedMult === 'number' ? b.speedMult : 1) * INTAKE_BASE_RPM)
  const actRpm = Math.round(b.actualRpm || 0)
  controls.appendChild(
    createSliderInputControl({
      label: '🌀 目标转速',
      unit: 'RPM',
      min: INTAKE_MIN_RPM,
      max: INTAKE_MAX_RPM,
      step: 50,
      value: Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, curRpm)),
      actualId: 'inspActualIntakeRpm',
      actualText: `实际 ${actRpm} RPM`,
      title: '精确调节鼓风机目标转速（实际转速受供电等机器整体效率影响，功耗随转速提升）',
      onChange: (val, commit) => {
        b.targetRpm = val
        b.speedMult = val / INTAKE_BASE_RPM
        recomputePowerGrid(game)
        updateHUD()
        updateInspectorStatusOnly()
        if (commit) {
          sfxRotate()
          saveGame(game)
        }
      },
    }),
  )
}

export function addGasSepControls(b: Building<'gas_sep'>, { x, y, controls }: ControlContext) {
  const goPortsBtn = document.createElement('button')
  goPortsBtn.className = 'mini-btn selected'
  goPortsBtn.textContent = '🔌 在「接口」页配置气体过滤'
  goPortsBtn.addEventListener('click', () => {
    ui.inspectorTab = 'ports'
    sfxRotate()
    syncInspectorTabUI(true, hasObserveView(b.type), hasPortConfig(b.type))
    renderPortsTabView(x, y, b, true)
  })
  controls.appendChild(goPortsBtn)
}

export function addCasterControls(b: Building<'caster'>, { controls, refresh }: ControlContext) {
  CAST_MOLDS.forEach((m) => {
    const btn = document.createElement('button')
    btn.className = 'mini-btn' + ((b.mold || 'gear') === m.id ? ' selected' : '')
    btn.textContent = `模具:${m.name}`
    btn.addEventListener('click', () => {
      b.mold = m.id
      sfxRotate()
      saveGame(game)
      refresh()
    })
    controls.appendChild(btn)
  })
  const clrC = document.createElement('button')
  clrC.className = 'mini-btn danger'
  clrC.textContent = '🧹 清空坩埚'
  clrC.addEventListener('click', () => {
    b.inFluids = {}
    b.crafting = false
    b.progress = 0
    b.activeMat = null
    b.outputItem = null
    b.outputMat = null
    b.castTemp = b.temp ?? AMBIENT_TEMP
    sfxDemolish()
    saveGame(game)
    refresh()
    showToast('已清空铸造机坩埚')
  })
  controls.appendChild(clrC)
}

export function addAssemblerControls(b: Building<'assembler'>, { controls, refresh }: ControlContext) {
  ;[ASSEMBLER_RECIPES.circuit, ASSEMBLER_RECIPES.core].forEach((rec) => {
    const rid = rec.id
    const btn = document.createElement('button')
    btn.className = 'mini-btn' + (b.recipe === rid ? ' selected' : '')
    btn.textContent = rec.name
    btn.addEventListener('click', () => {
      if (b.recipe !== rid) {
        b.recipe = rid
        b.buffer = {}
        b.crafting = false
        b.progress = 0
        sfxRotate()
        saveGame(game)
        refresh()
      }
    })
    controls.appendChild(btn)
  })
}
