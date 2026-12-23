import { game } from '@/app/session'
import { rotate } from '@/core/directions'
import type { Building } from '@/core/types/building'
import { films, moduleLimits, type Film } from '@/data/membranes'
import { saveGame } from '@/persistence/local'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { createSliderInputControl } from '@/ui/controls/slider'
import { updateHUD } from '@/ui/hud'
import type { ControlContext } from './context'

const sides = ['北', '东', '南', '西']
const filmHint: Record<Film, string> = {
  polymer: '氧气比氮气更容易通过，二氧化碳也会富集。',
  sieve: '氢气更容易通过，适合处理合成气。',
  plain: '各组分的渗透性相同，可对照观察压差的影响。',
}

function option(label: string, selected: boolean, apply: () => void, view: ControlContext) {
  const btn = document.createElement('button')
  btn.className = 'mini-btn' + (selected ? ' selected' : '')
  btn.textContent = label
  btn.setAttribute('aria-pressed', String(selected))
  btn.onclick = () => {
    if (selected) return
    apply()
    saveGame(game)
    updateHUD()
    view.refresh()
  }
  return btn
}

export function addMembraneControls(b: Building<'membrane'>, view: ControlContext) {
  const row = document.createElement('div')
  row.className = 'flow-modes circuit-settings'
  const layout = document.createElement('small')
  layout.textContent =
    sides[rotate(b.dir, 2)] + '侧进气 · ' + sides[b.dir] + '侧渗透气 · ' + sides[rotate(b.dir)] + '侧滞留气'
  row.appendChild(layout)
  for (const key of Object.keys(films) as Film[]) {
    row.appendChild(
      option(
        films[key],
        key === b.film,
        () => {
          b.film = key
        },
        view,
      ),
    )
  }
  const note = document.createElement('small')
  note.textContent = filmHint[b.film] + ' 增大面积可提高通量，也可能降低纯度。'
  row.appendChild(note)
  view.controls.appendChild(row)
  view.controls.appendChild(
    createSliderInputControl({
      label: '有效膜面积',
      unit: '×',
      min: 0.25,
      max: moduleLimits.maxArea,
      step: 0.25,
      value: b.area,
      onChange(value, commit) {
        b.area = value
        if (commit) saveGame(game)
      },
    }),
  )
}

export function addRotorControls(b: Building<'turbine' | 'hydro_turbine'>, view: ControlContext) {
  const row = document.createElement('div')
  row.className = 'flow-modes'
  for (const expanded of [false, true]) {
    row.appendChild(
      option(
        expanded ? '膨胀级' : b.type === 'turbine' ? '热力叶轮' : '水力叶轮',
        !!b.expander === expanded,
        () => {
          b.expander = expanded
          b.genKW = b.smoothKW = b.rotorSpeed = b.warmSeconds = 0
          b.energy = undefined
          b.stream = undefined
          b.stateTag = '待流'
          recomputePowerGrid(game)
        },
        view,
      ),
    )
  }
  const note = document.createElement('small')
  note.textContent = b.expander
    ? '后接高压' + (b.type === 'turbine' ? '气' : '液') + '管，前接低压管。利用压差做功，检查出口温度和背压。'
    : b.type === 'turbine'
      ? '接入高温蒸汽并排走尾汽。制冷回路可改装膨胀级。'
      : '接入有压液体，前方接回液管、储罐或水域。'
  row.appendChild(note)
  view.controls.appendChild(row)
}
