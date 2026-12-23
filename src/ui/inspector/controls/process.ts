import { getFluidTotal } from '@/simulation/fluid/properties'
import { unloadPlate } from '@/simulation/electricity/electrodes'
import { chargeStage, liquidOutlet, splitStage } from '@/data/electrochem'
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

export function addElectricalControls(
  b: Building<'cell' | 'electrolyzer'>,
  { controls, refresh }: ControlContext,
) {
  const split = b.type === 'electrolyzer' || b.cellMode === 'electrolysis'
  const summary = document.createElement('div')
  summary.className = 'flow-modes circuit-settings'
  const info = document.createElement('small')
  info.id = 'electricReading'
  summary.appendChild(info)
  if (b.type === 'cell') {
    const modes = [
      [
        'rated',
        b.legacy ? '满载运行' : '测试负载',
        b.legacy
          ? '固定负载消耗余电，蓄电池按下方模式工作'
          : '内部负载将电功耗散为热，不向电网供电，不计入发电任务',
      ],
      ['grid', '跟随电网', split ? '从电网取电，外加电压驱动介质分解' : '只补电网缺口，无负载时停止放电'],
      ['open', '开路', '仅测量电势，停止充放电和电极消耗'],
    ] as const
    const help = document.createElement('small')
    if (split) summary.style.gridTemplateColumns = 'repeat(2,minmax(0,1fr))'
    for (const [id, name, description] of modes) {
      if (split && id === 'rated') continue
      const btn = document.createElement('button')
      const on = id === (b.circuit ?? 'rated')
      btn.className = 'mini-btn' + (on ? ' selected' : '')
      btn.textContent = name
      btn.setAttribute('aria-pressed', String(on))
      if (on) help.textContent = description
      btn.addEventListener('click', () => {
        b.circuit = id
        b.testKW = b.genKW = b.chargeKW = 0
        b.energy = undefined
        if (id === 'open') {
          b.stateTag = '开路 · 电流为零'
        }
        recomputePowerGrid(game)
        saveGame(game)
        refresh()
      })
      summary.appendChild(btn)
    }
    summary.appendChild(help)
  }
  controls.appendChild(summary)
  const storage = !split
  const max = storage ? chargeStage.volts : splitStage.volts
  controls.appendChild(
    createSliderInputControl({
      label: storage ? '蓄电池充电电压' : '电解电压',
      unit: 'V',
      min: 0,
      max,
      step: 0.1,
      value: b.biasV ?? max,
      onChange(value, commit) {
        b.biasV = value
        if (commit) saveGame(game)
      },
    }),
  )
}

export function addCellControls(b: Building<'cell'>, { x, y, controls, refresh }: ControlContext) {
  const modes = [
    ...(b.legacy ? [] : [{ id: 'electrolysis', label: '外加电解' }]),
    { id: 'auto', label: '自动调峰' },
    { id: 'discharge', label: '强制放电' },
    { id: 'charge', label: '强制充电' },
  ]
  const curMode = b.cellMode || 'auto'
  const split = curMode === 'electrolysis'
  const canSwitch = () => {
    if (getFluidTotal(b.gasOutBuf) + getFluidTotal(b.splitGas ?? {}) + getFluidTotal(b.liqOutBuf) < 1e-6)
      return true
    showToast('请先切到开路，接好出口并排完集气罩和排液缓冲')
    return false
  }
  for (const m of modes) {
    const mBtn = document.createElement('button')
    mBtn.className = 'mini-btn' + (curMode === m.id ? ' selected' : '')
    mBtn.setAttribute('aria-pressed', String(curMode === m.id))
    mBtn.textContent = m.label
    mBtn.addEventListener('click', () => {
      if (curMode === m.id) return
      if (split !== (m.id === 'electrolysis')) {
        if (!canSwitch()) return
        if (b.circuit === 'rated') b.circuit = 'grid'
        b.biasV = undefined
        b.testKW = b.genKW = b.chargeKW = 0
        b.energy = undefined
        b.storageActive = false
        b.activeSystemId = null
        b.reactionLabel = b.reactionEquation = undefined
        b.stateTag = '等待介质'
      }
      b.cellMode = m.id
      recomputePowerGrid(game)
      sfxRotate()
      saveGame(game)
      refresh()
    })
    controls.appendChild(mBtn)
  }
  const ports = document.createElement('button')
  const separated = split ? b.divided !== false : !!b.splitProducts
  ports.className = 'mini-btn' + (separated ? ' selected' : '')
  ports.textContent = split ? (separated ? '分极集气' : '共室集气') : '气液分排'
  ports.setAttribute('aria-pressed', String(separated))
  ports.addEventListener('click', () => {
    if (split) {
      if (!canSwitch()) return
      b.divided = !separated
    } else b.splitProducts = !b.splitProducts
    sfxRotate()
    saveGame(game)
    refresh()
  })
  controls.appendChild(ports)
  const group = document.createElement('div')
  group.className = 'flow-modes'
  const hint = document.createElement('small')
  hint.style.gridColumn = '1 / -1'
  const dirs = ['北', '东', '南', '西']
  hint.textContent = split
    ? (separated
        ? '阴极气朝' +
          dirs[b.dir] +
          '，阳极气朝' +
          dirs[liquidOutlet(b)] +
          '。两侧接好低压管，任一侧堵塞都会停机。'
        : '两极产气混合后朝' + dirs[b.dir] + '排出。其余三面可进液。') +
      ' 输入水，接电网并调电压。切换集气前先开路排空。'
    : (b.splitProducts
        ? '排气朝' + dirs[b.dir] + ' · 排液朝' + dirs[liquidOutlet(b)]
        : '气液共用' + dirs[b.dir] + '侧出口') + ' · 电极可退到相邻缓存箱'
  group.appendChild(hint)
  if (!split)
    for (const pole of ['anode', 'cathode'] as const) {
      const btn = document.createElement('button')
      btn.className = 'mini-btn'
      btn.textContent = pole === 'anode' ? '取出负极' : '取出正极'
      btn.addEventListener('click', () => {
        showToast(unloadPlate(game, x, y, b, pole))
        saveGame(game)
        updateHUD()
        refresh()
      })
      group.appendChild(btn)
    }
  controls.appendChild(group)
  const clrBtn = document.createElement('button')
  clrBtn.className = 'mini-btn'
  clrBtn.textContent = '清空槽体'
  clrBtn.addEventListener('click', () => {
    b.anode = []
    b.cathode = []
    b.electrolyte = {}
    b.gasIn = {}
    b.gasOutBuf = {}
    b.splitGas = {}
    b.testKW = 0
    b.liqOutBuf = {}
    b.genKW = 0
    b.smoothKW = 0
    b.chargeKW = 0
    b.smoothChargeKW = 0
    b.energy = undefined
    b.voltageV = 0
    b.ironConsFrac = 0
    b.electrodeWear = undefined
    b.storageActive = false
    b.reactionLabel = b.reactionEquation = undefined
    b.thermal = undefined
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
  const curMode = b.blowMode === 'mixed' || b.blowMode === 'env' ? b.blowMode : 'auto'
  const modes = document.createElement('div')
  modes.className = 'flow-modes'
  if (b.legacy) modes.style.gridTemplateColumns = 'repeat(3, minmax(0, 1fr))'
  const hint = document.createElement('small')
  hint.style.gridColumn = '1 / -1'
  for (const [mode, label, help] of [
    ['auto', '优先供氧', '提取当地氧气，满管时转为鼓风。远离废气可提高供氧量。'],
    ['mixed', '混合进气', '抽取当地混合气，出口接低压管或反应腔。尾气要有去路，富集可用压缩机和膜组件。'],
    ['env', '环境鼓风', '沿箭头吹散废气，加速沿途设备散热。'],
  ] as const) {
    if (mode === 'auto' && !b.legacy) continue
    const btn = document.createElement('button')
    btn.className = 'mini-btn' + (curMode === mode ? ' selected' : '')
    btn.textContent = label
    btn.title = help
    btn.setAttribute('aria-pressed', String(curMode === mode))
    if (curMode === mode) hint.textContent = help
    btn.addEventListener('click', () => {
      b.blowMode = mode
      sfxRotate()
      saveGame(game)
      refresh()
    })
    modes.appendChild(btn)
  }
  modes.appendChild(hint)
  controls.appendChild(modes)
  const curRpm =
    typeof b.targetRpm === 'number'
      ? Math.round(b.targetRpm)
      : Math.round((typeof b.speedMult === 'number' ? b.speedMult : 1) * INTAKE_BASE_RPM)
  const actRpm = Math.round(b.actualRpm || 0)
  controls.appendChild(
    createSliderInputControl({
      label: '目标转速',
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
  goPortsBtn.textContent = '在「接口」页配置气体过滤'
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
  clrC.textContent = '清空坩埚'
  clrC.addEventListener('click', () => {
    b.inFluids = {}
    b.crafting = false
    b.progress = 0
    b.activeMat = null
    b.outputItem = null
    b.outputMat = null
    b.solidFraction = undefined
    b.castTemp = b.temp ?? AMBIENT_TEMP
    sfxDemolish()
    saveGame(game)
    refresh()
    showToast('已清空铸造机坩埚')
  })
  controls.appendChild(clrC)
}

export function addAssemblerControls(b: Building<'assembler'>, { controls, refresh }: ControlContext) {
  Object.values(ASSEMBLER_RECIPES).forEach((rec) => {
    const rid = rec.id
    const btn = document.createElement('button')
    btn.className = 'mini-btn' + (b.recipe === rid ? ' selected' : '')
    btn.setAttribute('aria-pressed', String(b.recipe === rid))
    btn.textContent = rec.name
    btn.addEventListener('click', () => {
      if (b.recipe !== rid) {
        if (b.crafting || b.outputItem) {
          showToast('请先停料并送出当前工件，切换后保留待加工原料')
          return
        }
        b.recipe = rid
        sfxRotate()
        saveGame(game)
        refresh()
      }
    })
    controls.appendChild(btn)
  })
}
