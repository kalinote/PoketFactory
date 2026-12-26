import { PIPE_LIQUID_RATE_LS, PIPE_FILL_BAR, PIPE_MAX_LOSS_BAR, PUMP_RATE_LS } from '@/data/balance'
import type { Amounts } from '@/core/types/material'
import type { LiquidLayer } from '@/core/types/space'
import { FLUIDS } from '@/data/fluids'
import { mixtureCapacity } from '../thermal/physics'

// rho [kg/L] * g [m/s²] * h [m] -> bar at the current Z scale.
export const GRAVITY_BAR = 9.81 / 100
export const groupOf = (key: string) =>
  FLUIDS[key]?.miscible ? 'mix:' + FLUIDS[key]!.miscible : 'pure:' + (FLUIDS[key]?.solvent ?? key)

export function hydraulic(map: Amounts) {
  let liters = 0,
    mass = 0,
    viscosity = 0,
    conductivity = 0
  for (const key in map) {
    const f = FLUIDS[key],
      n = map[key]!
    if (f?.kind !== 'liquid' || !(n > 0)) continue
    liters += n
    mass += f.density * n
    viscosity += f.viscosity * n
    conductivity += f.conductivity * n
  }
  return {
    liters,
    density: liters ? mass / liters : 0,
    viscosity: liters ? viscosity / liters : 1,
    conductivity: liters ? conductivity / liters : 0,
  }
}
export function liquidHead(map: Amounts) {
  return hydraulic(map).density * GRAVITY_BAR
}
// Bounded mobility approximation. Low viscosity never removes a port's rated flow limit.
export function mobility(viscosity: number) {
  return Math.min(2, 1 / Math.sqrt(viscosity))
}

export function layer(fluids: Amounts, temp: number): LiquidLayer {
  const keys = Object.keys(fluids)
  if (!keys.length || !Number.isFinite(temp)) throw Error('空液层或温度无效')
  // Surface parcels move every step. A pure phase needs no grouping or
  // independent property scans. Use the same arithmetic as a mixture so
  // resuming a save and mixing an extra species give consistent results.
  if (keys.length === 1) {
    const key = keys[0]!,
      f = FLUIDS[key],
      liters = fluids[key]!
    if (f?.kind !== 'liquid' || !(liters > 0 && Number.isFinite(liters))) throw Error('液层组分无效 ' + key)
    return {
      group: groupOf(key),
      fluids,
      temp,
      liters,
      density: (f.density * liters) / liters,
      viscosity: (f.viscosity * liters) / liters,
      conductivity: (f.conductivity * liters) / liters,
      capacity: mixtureCapacity(fluids),
    }
  }
  keys.sort()
  const group = groupOf(keys[0]!)
  for (const key of keys) {
    const n = fluids[key]!
    if (FLUIDS[key]?.kind !== 'liquid' || groupOf(key) !== group || !(n > 0 && Number.isFinite(n)))
      throw Error('液层组分无效 ' + key)
  }
  return { group, fluids, temp, ...hydraulic(fluids), capacity: mixtureCapacity(fluids) }
}

export function liquidLayers(map: Amounts, temp: number) {
  const grouped = new Map<string, Amounts>()
  for (const key of Object.keys(map).sort()) {
    const n = map[key]!
    if (!(n > 0) || FLUIDS[key]?.kind !== 'liquid') continue
    const group = groupOf(key)
    let f = grouped.get(group)
    if (!f) grouped.set(group, (f = {}))
    f[key] = n
  }
  return [...grouped.values()].map((f) => layer(f, temp)).sort(byDensity)
}

export function byDensity(a: LiquidLayer, b: LiquidLayer) {
  // Stable sort preserves contact order for neutrally buoyant layers.
  return b.density - a.density
}

export function addAmounts(to: Amounts, map: Amounts, scale = 1) {
  for (const key in map) {
    const v = map[key]! * scale
    if (v > 0) to[key] = (to[key] ?? 0) + v
  }
}
export function scaled(map: Amounts, scale: number) {
  const result: Amounts = {}
  addAmounts(result, map, scale)
  return result
}

export function liquidName(map: Amounts) {
  return Object.keys(map)
    .filter((k) => map[k]! > 0)
    .map((k) => FLUIDS[k]?.name ?? k)
    .join(' · ')
}

// Keep the passive pressure response for gravity drainage and partially
// filled pipes. Only externally pressurised links need to carry 200 L/s
// across the running head loss. Apply length to resistance before the rated ceiling.
export function pipeLiquidRate(dp: number, viscosity: number, gauge: number, passive: number, friction = 1) {
  const conductance = gauge > PIPE_FILL_BAR ? PUMP_RATE_LS / PIPE_MAX_LOSS_BAR : passive
  return Math.min(PIPE_LIQUID_RATE_LS, (Math.max(0, dp) * conductance * mobility(viscosity)) / friction)
}
