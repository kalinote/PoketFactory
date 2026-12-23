import { game } from '@/app/session'
import { AREA, MIX_STEP } from '@/data/atmosphere'
import { COLS, ROWS, P_ATM_BAR } from '@/data/balance'
import { cam } from '@/rendering/camera'
import { airId, readAir } from '@/simulation/environment/air'
import { ui } from './state'

export type View = NonNullable<typeof ui.airView>

export function probeAt(view: View) {
  return (
    view.pinned ??
    ui.hoverTile ?? {
      x: Math.max(0, Math.min(COLS - 1, Math.floor((ui.viewW / 2 - cam.x) / (cam.zoom * ui.tileSize)))),
      y: Math.max(0, Math.min(ROWS - 1, Math.floor((ui.viewH / 2 - cam.y) / (cam.zoom * ui.tileSize)))),
    }
  )
}

export function flowVector(id: number) {
  const f = game.world.atmosphere.flows.get(id)
  // Two opposite faces report the same through-flow. Average their vectors.
  const x = (f?.dx ?? 0) / (2 * MIX_STEP),
    y = (f?.dy ?? 0) / (2 * MIX_STEP)
  return { x, y, speed: Math.hypot(x, y) }
}

function fieldValue(v: View, id: number) {
  if (v.mode === 'flow') return flowVector(id).speed
  const p = readAir(game, id)
  if (v.mode === 'pressure') return p.pressure
  if (v.mode === 'temp') return p.temp
  return 100 * (p.fractions[v.gas] ?? 0)
}

const ramp = [
  [46, 130, 228],
  [62, 195, 209],
  [73, 112, 120],
  [253, 183, 78],
  [246, 86, 65],
]
const colors = Array.from({ length: 101 }, (_, i) => {
  const k = Math.min(3, Math.floor(i / 25)),
    t = i / 25 - k
  const rgb = ramp[k]!.map((c, j) => Math.round(c * (1 - t) + ramp[k + 1]![j]! * t))
  return 'rgba(' + rgb.join(',') + ',' + (0.19 + (0.54 * Math.abs(i - 50)) / 50) + ')'
})
// The wind overlay stays cool even when the whole valley has a strong draft.
const windColors = Array.from(
  { length: 101 },
  (_, i) =>
    'rgba(10,' +
    Math.round(38 + 0.78 * i) +
    ',' +
    Math.round(52 + 0.83 * i) +
    ',' +
    (0.32 + (0.36 * i) / 100) +
    ')',
)
type Field = {
  flowing: number | null
  clock: number
  map: typeof game.world.atmosphere
  key: string
  min: number
  max: number
  center: number
  values: Float64Array
}
let field: Field | undefined
export function airField(v: View) {
  const a = game.world.atmosphere
  const offset = airId(game, 0, 0, v.layer)
  const key = [v.mode, v.gas, offset, game.world.space.revision].join('/')
  if (field && field.map === a && field.clock === a.clock && field.key === key) return field
  let min = Infinity,
    max = -Infinity
  const values = new Float64Array(AREA)
  let flowing = v.mode === 'flow' ? 0 : null
  for (let i = 0; i < AREA; i++) {
    const n = fieldValue(v, i + offset)
    values[i] = n
    if (flowing !== null && n >= 0.1) flowing++
    min = Math.min(min, n)
    max = Math.max(max, n)
  }
  const base = a.map.base
  const backgroundPressure = (((P_ATM_BAR * base.amountSL) / base.volumeL) * (base.tempC + 273.15)) / 298.15
  const center =
    v.mode === 'temp'
      ? base.tempC
      : v.mode === 'pressure'
        ? backgroundPressure
        : v.mode === 'gas'
          ? (base.fractions[v.gas] ?? 0) * 100
          : 0
  // Fixed neutral colour at the undisturbed background. Keep trace gases visible.
  const span = Math.max(
    v.mode === 'flow' ? 100 : v.mode === 'pressure' ? 0.03 : v.mode === 'temp' ? 5 : 0.5,
    max - center,
    center - min,
  )
  min = Math.max(v.mode === 'temp' ? -273 : 0, center - span)
  max = Math.min(v.mode === 'gas' ? 100 : Infinity, center + span)
  return (field = { clock: a.clock, map: a, key, min, max, center, values, flowing })
}
export function fieldColor(field: Field, id: number) {
  if (field.flowing !== null) return windColors[Math.round((100 * (field.values[id] ?? 0)) / field.max)]!
  const delta = (field.values[id] ?? field.center) - field.center
  const span = delta < 0 ? field.center - field.min : field.max - field.center
  return colors[50 + (span ? Math.round((50 * delta) / span) : 0)] ?? 'transparent'
}
