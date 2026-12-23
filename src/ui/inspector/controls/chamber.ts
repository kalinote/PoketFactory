import { game } from '@/app/session'
import { sfxDemolish, sfxRotate } from '@/audio/effects'
import { getChamberStats } from '@/buildings/chambers'
import { AMBIENT_TEMP, CHAMBER_MOD_ROLES, SMELTER_MAX_TEMP_C } from '@/data/balance'
import { COSTS } from '@/data/buildings'
import { saveGame } from '@/persistence/local'
import { render } from '@/rendering/renderer'
import { createSliderInputControl } from '@/ui/controls/slider'
import { showToast } from '@/ui/hud'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { selectTool } from '@/ui/toolbar'

import type { Building, Chamber } from '@/core/types/building'
import type { ControlContext } from './context'

export function addChamberControls(b: Chamber, { x, y, controls, refresh }: ControlContext) {
  if (b.type === 'smelter') {
    const rawT = typeof b.targetTempC === 'number' ? b.targetTempC : 750
    const curT =
      rawT >= 9000 ? SMELTER_MAX_TEMP_C : Math.max(0, Math.min(SMELTER_MAX_TEMP_C, Math.round(rawT)))
    const actT =
      typeof b.effectiveTargetTempC === 'number'
        ? b.effectiveTargetTempC
        : curT <= 0
          ? 0
          : Math.round(AMBIENT_TEMP + (curT - AMBIENT_TEMP) * (b.powered ? b.powerRatio || 0 : 0))
    controls.appendChild(
      createSliderInputControl({
        label: '设定温度',
        unit: '°C',
        min: 0,
        max: SMELTER_MAX_TEMP_C,
        step: 10,
        value: curT,
        actualId: 'inspActualTargetTemp',
        actualText: curT <= 0 ? '加热关闭' : `实际控温 ${actT}°C`,
        title: '精确调节电炉目标温度（0°C 为关闭加热；实际可达控温上限受供电效率影响）',
        onChange: (val, commit) => {
          b.targetTempC = val
          updateInspectorStatusOnly()
          if (commit) {
            sfxRotate()
            saveGame(game)
          }
        },
      }),
    )
  } else {
    const burnBtn = document.createElement('button')
    burnBtn.className = 'mini-btn' + (b.burnEnabled !== false ? ' selected' : '')
    burnBtn.textContent = b.burnEnabled !== false ? '燃煤点火:开' : '燃煤点火:关'
    burnBtn.addEventListener('click', () => {
      b.burnEnabled = b.burnEnabled === false
      sfxRotate()
      saveGame(game)
      refresh()
    })
    controls.appendChild(burnBtn)
    const duct = document.createElement('button')
    duct.className = 'mini-btn' + (b.ducted ? ' selected' : '')
    duct.setAttribute('aria-pressed', String(!!b.ducted))
    duct.textContent = b.ducted ? '火箱 · 管道供风' : '火箱 · 自然通风'
    duct.title = '启用后，气体入口改向独立火箱供风，烟气排入环境。液体入口仍向受热腔供料。'
    duct.onclick = () => {
      b.ducted = !b.ducted
      showToast(b.ducted ? '气体入口已接到独立火箱，请接入含氧气流' : '火箱恢复自然通风，气体入口回到反应腔')
      saveGame(game)
      refresh()
    }
    controls.appendChild(duct)
  }

  const extBtn = document.createElement('button')
  extBtn.className = 'mini-btn'
  extBtn.style.cssText = 'border-color:#38bdf8;color:#38bdf8;'
  extBtn.textContent = game.runtime.creativeMode ? '+ 扩展腔体(免费)' : `+ 扩展腔体($${COSTS.chamber_ext})`
  extBtn.addEventListener('click', () => {
    selectTool('chamber_ext')
    sfxRotate()
    showToast('请在紧邻反应腔的空地上放置扩展腔体模块')
  })
  controls.appendChild(extBtn)

  const clearChBtn = document.createElement('button')
  clearChBtn.className = 'mini-btn danger'
  clearChBtn.style.marginLeft = '0'
  clearChBtn.textContent = '清空腔体'
  clearChBtn.addEventListener('click', () => {
    b.solids = []
    b.gasesIn = {}
    b.waterInL = 0
    b.ch3ohInL = 0
    b.liquidFeed = undefined
    b.surfaceStock = undefined
    b.gasifyCoalRem = 0
    b.boilingLiquid = undefined
    b.boilingNow = false
    b.gasOutBuf = {}
    b.liqOutBuf = {}
    b.outputItem = null
    b.outputQueue = []
    b.portWarn = ''
    b.pendingRuleId = null
    b.activeRuleId = null
    b.progress = 0
    b.chamberPress = 0
    sfxDemolish()
    saveGame(game)
    updateInspectorStatusOnly()
    render()
    showToast('已清空反应腔内全部物料')
  })
  controls.appendChild(clearChBtn)
  // Boiler back-pressure relief valve setting (precision slider+input, affected by efficiency)
  const cStBp = getChamberStats(game, x, y)
  const bpMax = Math.max(4, Math.round(cStBp.maxBar * 10) / 10)
  const curBp = Math.max(0, Math.min(bpMax, +(b.backPressBar || 0).toFixed(1)))
  const effBp = typeof b.effectiveBackPressBar === 'number' ? b.effectiveBackPressBar : curBp
  controls.appendChild(
    createSliderInputControl({
      label: '背压设定',
      unit: 'bar',
      min: 0,
      max: bpMax,
      step: 0.5,
      value: curBp,
      actualId: 'inspActualBackPress',
      actualText: curBp <= 0 ? '直排 (0 bar)' : `实际背压 ${effBp.toFixed(1)} bar`,
      title: `精确调节出气背压阀（耐压上限 ${cStBp.maxBar}bar；实际维持背压受机器效率影响）`,
      onChange: (val, commit) => {
        b.backPressBar = val
        updateInspectorStatusOnly()
        if (commit) {
          sfxRotate()
          saveGame(game)
        }
      },
    }),
  )
}

export function addChamberExtControls(b: Building<'chamber_ext'>, { controls, refresh }: ControlContext) {
  CHAMBER_MOD_ROLES.forEach((role) => {
    const btn = document.createElement('button')
    btn.className = 'mini-btn' + ((b.modRole || 'port') === role.id ? ' selected' : '')
    btn.textContent = role.short
    btn.title = role.desc
    btn.addEventListener('click', () => {
      b.modRole = role.id
      sfxRotate()
      saveGame(game)
      refresh()
      render()
    })
    controls.appendChild(btn)
  })
  const extBtn = document.createElement('button')
  extBtn.className = 'mini-btn'
  extBtn.style.cssText = 'border-color:#38bdf8;color:#38bdf8;'
  extBtn.textContent = '+ 继续扩展'
  extBtn.addEventListener('click', () => {
    selectTool('chamber_ext')
    sfxRotate()
    showToast('请在相邻空地上继续拼接扩展腔体')
  })
  controls.appendChild(extBtn)
}
