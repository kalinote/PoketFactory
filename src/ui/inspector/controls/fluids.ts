import { game } from '@/app/session'
import { sfxDemolish, sfxRotate } from '@/audio/effects'
import { isTankBuilding } from '@/buildings/guards'
import { TANK_MOD_ROLES } from '@/data/balance'
import { COSTS } from '@/data/buildings'
import { saveGame } from '@/persistence/local'
import { render } from '@/rendering/renderer'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { createSliderInputControl } from '@/ui/controls/slider'
import { showToast } from '@/ui/hud'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { selectTool } from '@/ui/toolbar'

import type { Building, Container, Tank } from '@/core/types/building'
import type { ControlContext } from './context'

export function addHeatExchangerControls(
  b: Building<'heat_exchanger'>,
  { controls, refresh }: ControlContext,
) {
  const liqTot = getFluidTotal(b.fluids || {})
  if (liqTot > 0.01) {
    const clrHx = document.createElement('button')
    clrHx.className = 'mini-btn danger'
    clrHx.textContent = '排空流体'
    clrHx.addEventListener('click', () => {
      b.fluids = {}
      b.fluidType = null
      b.volL = 0
      b.pressure = 0
      sfxDemolish()
      saveGame(game)
      refresh()
      render()
    })
    controls.appendChild(clrHx)
  }
}

export function addValveControls(b: Building<'valve'>, { controls, refresh }: ControlContext) {
  const curPct = b.open ? Math.round((b.flowRate ?? 1.0) * 100) : 0
  const toggleBtn = document.createElement('button')
  toggleBtn.className = 'mini-btn' + (b.open ? ' selected' : '')
  toggleBtn.textContent = b.open ? '开启' : '关闭'
  toggleBtn.addEventListener('click', () => {
    if (b.open) {
      if ((b.flowRate ?? 1.0) > 0) b.lastOpenRate = b.flowRate
      b.open = false
    } else {
      b.open = true
      if ((b.flowRate ?? 0) <= 0) b.flowRate = b.lastOpenRate || 1.0
    }
    sfxRotate()
    saveGame(game)
    refresh()
  })
  controls.appendChild(toggleBtn)
  controls.appendChild(
    createSliderInputControl({
      label: '阀门开度',
      unit: '%',
      min: 0,
      max: 100,
      step: 1,
      value: curPct,
      actualId: 'inspActualValvePct',
      actualText: b.open ? `开启 ${curPct}%` : '已关闭',
      title: '精确调节管道阀流通开度（0% 为关闭，100% 为全开）',
      onChange: (val, commit) => {
        if (val <= 0) {
          b.open = false
          b.flowRate = 0
        } else {
          b.open = true
          b.flowRate = val / 100
          b.lastOpenRate = b.flowRate
        }
        const actEl = document.getElementById('inspActualValvePct')
        if (actEl) actEl.textContent = b.open ? `开启 ${val}%` : '已关闭'
        toggleBtn.className = 'mini-btn' + (b.open ? ' selected' : '')
        toggleBtn.textContent = b.open ? '开启' : '关闭'
        updateInspectorStatusOnly()
        if (commit) {
          sfxRotate()
          saveGame(game)
        }
      },
    }),
  )
}

export function addTankControls(b: Tank, { controls, refresh }: ControlContext) {
  const ventBtn = document.createElement('button')
  ventBtn.className = 'mini-btn' + (b.ventOpen ? ' selected' : '')
  ventBtn.style.borderColor = b.ventOpen ? '#38bdf8' : ''
  ventBtn.textContent = b.ventOpen ? '泄压:开(常压)' : '泄压:关(密闭)'
  ventBtn.title = '打开相当于给储罐开盖：仅释放多余气体至与大气压(0bar表压)平衡，不释放液体和固体'
  ventBtn.addEventListener('click', () => {
    b.ventOpen = !b.ventOpen
    if (!b.ventOpen) b.ventingNow = false
    sfxRotate()
    saveGame(game)
    refresh()
    render()
    showToast(b.ventOpen ? '已开盖泄压：仅释放多余气体至大气压(0bar)' : '已关闭泄压阀：恢复密闭保压')
  })
  controls.appendChild(ventBtn)
  const tExtBtn = document.createElement('button')
  tExtBtn.className = 'mini-btn'
  tExtBtn.style.cssText = 'border-color:#38bdf8;color:#38bdf8;'
  tExtBtn.textContent = game.runtime.creativeMode ? '+ 扩展储罐(免费)' : `+ 扩展储罐($${COSTS.tank_ext})`
  tExtBtn.title = '紧贴储罐拼接扩展模块：可扩容、保温承压或搅拌加速反应，并新增顶/底/关管口'
  tExtBtn.addEventListener('click', () => {
    selectTool('tank_ext')
    sfxRotate()
    showToast('请在储罐相邻空地上点击拼接储罐扩展模块')
  })
  controls.appendChild(tExtBtn)
}

export function addTankExtControls(b: Building<'tank_ext'>, { controls, refresh }: ControlContext) {
  TANK_MOD_ROLES.forEach((role) => {
    const rBtn = document.createElement('button')
    rBtn.className = 'mini-btn' + ((b.modRole || 'cap') === role.id ? ' selected' : '')
    rBtn.textContent = role.short
    rBtn.title = role.desc
    rBtn.addEventListener('click', () => {
      b.modRole = role.id
      sfxRotate()
      saveGame(game)
      refresh()
      render()
    })
    controls.appendChild(rBtn)
  })
  const tContBtn = document.createElement('button')
  tContBtn.className = 'mini-btn'
  tContBtn.style.cssText = 'border-color:#38bdf8;color:#38bdf8;'
  tContBtn.textContent = '+ 继续扩展'
  tContBtn.addEventListener('click', () => {
    selectTool('tank_ext')
    sfxRotate()
    showToast('请在相邻空地上继续拼接储罐扩展模块')
  })
  controls.appendChild(tContBtn)
}

export function addContainerControls(b: Container, { controls }: ControlContext) {
  const drainBtn = document.createElement('button')
  drainBtn.className = 'mini-btn danger'
  drainBtn.style.marginLeft = '0'
  drainBtn.textContent = isTankBuilding(b) ? '一键清空' : '一键排空'
  drainBtn.addEventListener('click', () => {
    const hasSolids = isTankBuilding(b) && ((b.solids || []).length > 0 || (b.outputQueue || []).length > 0)
    if ((!b.fluidType || b.volL <= 0) && !hasSolids && !b.frozen && !b.held) {
      showToast('当前内部已为空')
      return
    }
    b.fluids = {}
    b.frozen = undefined
    b.held = undefined
    b.lastPhaseEvent = undefined
    b.fluidType = null
    b.volL = 0
    b.pressure = 0
    if (isTankBuilding(b)) {
      b.solids = []
      b.outputQueue = []
      b.activeRuleId = null
      b.progress = 0
      b.boilingNow = false
      b.ventingNow = false
    }
    sfxDemolish()
    saveGame(game)
    updateInspectorStatusOnly()
    render()
    showToast(isTankBuilding(b) ? '已清空储罐内全部流体与固体' : '已一键排空内部流体')
  })
  controls.appendChild(drainBtn)
}
