import { command } from '@/app/session'
interface SliderOptions {
  label: string
  title?: string
  actualId?: string
  actualText?: string
  unit?: string
  value: number
  min: number
  max: number
  step: number
  onChange(value: number, commit: boolean): void
}
export function createSliderInputControl(opts: SliderOptions) {
  const card = document.createElement('div')
  card.className = 'ctrl-slider-card'
  if (opts.title) card.title = opts.title

  const head = document.createElement('div')
  head.className = 'ctrl-slider-head'
  const lbl = document.createElement('span')
  lbl.className = 'ctrl-slider-label'
  lbl.textContent = opts.label
  head.appendChild(lbl)

  if (opts.actualText !== undefined || opts.actualId) {
    const act = document.createElement('span')
    act.className = 'ctrl-slider-actual'
    if (opts.actualId) act.id = opts.actualId
    act.textContent = opts.actualText || ''
    head.appendChild(act)
  }
  card.appendChild(head)

  const row = document.createElement('div')
  row.className = 'ctrl-slider-row'

  const range = document.createElement('input')
  range.type = 'range'
  range.setAttribute('aria-label', opts.label)
  range.className = 'ctrl-slider-range'
  range.min = String(opts.min)
  range.max = String(opts.max)
  range.step = String(opts.step)
  range.value = String(opts.value)

  const num = document.createElement('input')
  num.type = 'number'
  num.setAttribute('aria-label', opts.label)
  num.className = 'ctrl-slider-num'
  num.min = String(opts.min)
  num.max = String(opts.max)
  num.step = String(opts.step)
  num.value = String(opts.value)

  const unit = document.createElement('span')
  unit.className = 'ctrl-slider-unit'
  unit.textContent = opts.unit || ''

  const clampVal = (raw: string) => {
    const v = parseFloat(raw)
    if (Number.isNaN(v)) return opts.min
    const clamped = Math.max(opts.min, Math.min(opts.max, v))
    if (opts.step >= 1) return Math.round(clamped)
    const digits = String(opts.step).split('.')[1]?.length ?? 0
    const snapped = opts.min + Math.round((clamped - opts.min) / opts.step) * opts.step
    return Math.min(opts.max, Number(snapped.toFixed(digits)))
  }

  range.addEventListener('input', () => {
    const v = clampVal(range.value)
    num.value = String(v)
    opts.onChange(v, false)
    command()
  })
  range.addEventListener('change', () => {
    const v = clampVal(range.value)
    num.value = String(v)
    opts.onChange(v, true)
  })
  num.addEventListener('change', () => {
    const v = clampVal(num.value)
    range.value = String(v)
    num.value = String(v)
    opts.onChange(v, true)
  })
  num.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') num.blur()
  })

  row.appendChild(range)
  row.appendChild(num)
  if (opts.unit) row.appendChild(unit)
  card.appendChild(row)
  return card
}
