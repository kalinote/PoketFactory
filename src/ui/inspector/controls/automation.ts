import { isStopped } from '@/buildings/kinds'
import { game } from '@/app/session'
import type { Actuator, Building } from '@/core/types/building'
import { wire } from '@/ui/wiring'
import { saveGame } from '@/persistence/local'
import { render } from '@/rendering/renderer'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { showToast, updateHUD } from '@/ui/hud'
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
  const toggle = button(
    b.control ? (b.control.manual ? '自动控制已暂停' : '已启用自动控制') : '自动控制',
    !!b.control,
  )
  toggle.onclick = () => wire(b, { x: view.x, y: view.y, z: game.world.level }, () => view.refresh())
  view.controls.append(toggle)
  if (b.type !== 'valve' && (!b.control || b.control.manual)) {
    const stopped = isStopped(b)
    const manual = button(stopped ? '手动启动' : '手动停机', stopped)
    manual.onclick = () => {
      if (b.control?.logic) {
        b.control.override = stopped
        if (!b.control.locked && b.signalValue !== null) b.control.running = stopped
      } else if (b.control) b.control.running = stopped
      else b.manualStop = stopped ? undefined : true
      commit(view)
    }
    view.controls.append(manual)
  }
}
