import { game } from '@/app/session'
import type { Actuator, Building, Signal, SignalControl } from '@/core/types/building'
import { COLS, ROWS } from '@/data/balance'
import { BUILDING_NAMES } from '@/data/buildings'
import { saveGame } from '@/persistence/local'
import { render } from '@/rendering/renderer'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { readSignal, sampleControl, signals, SIGNAL_LIST, validControl } from '@/simulation/fluid/control'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { showToast, updateHUD } from '@/ui/hud'
import { getBuildingAt } from '@/world/grid'
import type { ControlContext } from './context'

function commit({ refresh }: ControlContext) {
  recomputePowerGrid(game)
  saveGame(game)
  updateHUD()
  refresh()
  render()
}

function button(text: string, selected = false) {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'mini-btn' + (selected ? ' selected' : '')
  btn.textContent = text
  return btn
}

export function addFlowMode(b: Building<'regulator' | 'heat_exchanger'>, view: ControlContext) {
  const row = document.createElement('div')
  row.className = 'flow-modes'
  const hx = b.type === 'heat_exchanger'
  const names = hx ? ['空气散热', '双流路换热'] : ['做功膨胀', '节流降压']
  const active = hx ? !!b.isolated : !!b.throttle
  for (const [index, name] of names.entries()) {
    const mode = index === 1
    const btn = button(name, active === mode)
    btn.setAttribute('aria-pressed', String(active === mode))
    btn.onclick = () => {
      if (mode === active) return
      if (b.type === 'heat_exchanger') {
        if (getFluidTotal(b.fluids) > 0) {
          showToast('请先截断进料并排空换热器，再切换流路')
          view.refresh()
          return
        }
        b.isolated = mode
        b.channels = undefined
        b.thermal = undefined
        b.lastTransferKW = 0
      } else {
        b.throttle = mode
        b.genKW = 0
        b.stream = undefined
        b.warmSeconds = 0
      }
      b.stateTag = '待流'
      commit(view)
    }
    row.appendChild(btn)
  }
  view.controls.appendChild(row)
}

export function addAutomation(b: Actuator, view: ControlContext) {
  const current = b.control
  const toggle = button(current ? '已启用自动控制' : '自动控制', !!current)
  toggle.setAttribute('aria-expanded', 'false')
  view.controls.appendChild(toggle)
  const form = document.createElement('div')
  form.className = 'signal-editor'
  form.hidden = true
  view.controls.appendChild(form)
  toggle.onclick = () => {
    form.hidden = !form.hidden
    toggle.setAttribute('aria-expanded', String(!form.hidden))
    if (form.hidden) return
    form.replaceChildren()
    const field = (name: string, tag: 'input' | 'select') => {
      const label = document.createElement('label')
      label.textContent = name
      const el = document.createElement(tag)
      el.setAttribute('aria-label', name)
      label.appendChild(el)
      form.appendChild(label)
      return el
    }
    const kind = field('信号', 'select') as HTMLSelectElement
    for (const key of SIGNAL_LIST) kind.add(new Option(signals[key].name, key))
    kind.value =
      current?.signal ??
      (b.type === 'steam_trap' || b.type === 'pump'
        ? 'level'
        : b.type === 'regulator'
          ? 'pressure'
          : 'temperature')
    const sensor = field('监测设备', 'select') as HTMLSelectElement
    const polarity = field('启停条件', 'select') as HTMLSelectElement
    polarity.add(new Option('高启低停', 'high'))
    polarity.add(new Option('低启高停', 'low'))
    polarity.value = (current?.above ?? b.type !== 'pump') ? 'high' : 'low'
    const low = field('下限', 'input') as HTMLInputElement
    const high = field('上限', 'input') as HTMLInputElement
    const hint = document.createElement('small')
    form.appendChild(hint)
    function listSources() {
      const signal = kind.value as Signal
      const def = signals[signal]
      const options = []
      for (let y = 0; y < ROWS; y++)
        for (let x = 0; x < COLS; x++) {
          const src = getBuildingAt(game, x, y)
          if (!src || src === b) continue
          const v = readSignal(game, x, y, signal)
          if (v === null) continue
          options.push({
            x,
            y,
            d: Math.abs(x - view.x) + Math.abs(y - view.y),
            label: `${BUILDING_NAMES[src.type]} (${x + 1},${y + 1}) · ${+v.toFixed(1)}${def.unit}`,
          })
        }
      sensor.replaceChildren()
      for (const o of options.sort((a, b) => a.d - b.d))
        sensor.add(new Option(o.label, String(o.y * COLS + o.x)))
      if (current?.signal === signal) sensor.value = String(current.y * COLS + current.x)
      for (const input of [low, high]) {
        input.type = 'number'
        input.step = '0.1'
        input.min = String(def.min)
        input.max = String(def.max)
      }
      low.value = String(current?.signal === signal ? current.low : def.low)
      high.value = String(current?.signal === signal ? current.high : def.high)
      hint.textContent = options.length
        ? `单位 ${def.unit} · 两个阈值之间保持原状态`
        : '请先建造能提供此信号的设备'
    }
    kind.onchange = listSources
    listSources()
    const apply = button('应用控制', true)
    apply.onclick = () => {
      const n = Number(sensor.value)
      const c: SignalControl = {
        signal: kind.value as Signal,
        x: n % COLS,
        y: Math.floor(n / COLS),
        above: polarity.value === 'high',
        low: low.valueAsNumber,
        high: high.valueAsNumber,
        running: current?.running ?? false,
      }
      if (sensor.value === '' || readSignal(game, c.x, c.y, c.signal) === null)
        return showToast('请选择有效的监测设备')
      if (!validControl(c)) return showToast('下限须小于上限，且最多保留一位小数')
      if (b.type === 'valve' && !b.flowRate) b.flowRate = b.lastOpenRate || 1
      b.control = c
      sampleControl(game, b)
      commit(view)
    }
    form.appendChild(apply)
    if (current) {
      const disable = button('恢复手动')
      disable.onclick = () => {
        b.control = undefined
        b.signalValue = undefined
        commit(view)
      }
      form.appendChild(disable)
    }
    form.scrollIntoView({ block: 'nearest' })
  }
}
