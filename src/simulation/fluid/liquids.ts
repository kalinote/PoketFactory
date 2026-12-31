import { PIPE_LIQUID_RATE_LS, PIPE_FILL_BAR, PIPE_MAX_LOSS_BAR, PUMP_RATE_LS } from '@/data/balance'
import type { Amounts } from '@/core/types/material'
import type { LiquidLayer } from '@/core/types/space'
import { FLUIDS } from '@/data/fluids'
import { FLUID_HEAT_SCALE, componentHeat } from '../thermal/physics'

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

export function layer(fluids: Amounts, temp: number, reuse?: LiquidLayer): LiquidLayer {
  // Validate and accumulate in insertion order, as hydraulic and
  // mixtureCapacity do. Only the grouping of *different* liquids below
  // needs a canonical key order, never this homogeneous parcel.
  if (!Number.isFinite(temp)) throw Error('空液层或温度无效')
  let group = '',
    liters = 0,
    mass = 0,
    viscosity = 0,
    conductivity = 0,
    heat = 0
  for (const key in fluids) {
    const f = FLUIDS[key],
      n = fluids[key]!,
      phase = groupOf(key)
    if (f?.kind !== 'liquid' || !(n > 0 && Number.isFinite(n)) || (group && group !== phase))
      throw Error('液层组分无效 ' + key)
    group = phase
    liters += n
    mass += f.density * n
    viscosity += f.viscosity * n
    conductivity += f.conductivity * n
    heat += componentHeat(n, f)
  }
  if (!group) throw Error('空液层或温度无效')
  if (reuse) {
    reuse.group = group
    reuse.fluids = fluids
    reuse.temp = temp
    reuse.liters = liters
    reuse.density = mass / liters
    reuse.viscosity = viscosity / liters
    reuse.conductivity = conductivity / liters
    reuse.capacity = heat * FLUID_HEAT_SCALE
    return reuse
  }
  return {
    group,
    fluids,
    temp,
    liters,
    density: mass / liters,
    viscosity: viscosity / liters,
    conductivity: conductivity / liters,
    capacity: heat * FLUID_HEAT_SCALE,
  }
}

export function liquidLayers(map: Amounts, temp: number) {
  const keys = Object.keys(map)
  if (keys.length === 1) {
    const key = keys[0]!,
      n = map[key]!
    return n > 0 && FLUIDS[key]?.kind === 'liquid' ? [layer({ [key]: n }, temp)] : []
  }
  // Two components are frequent on a condensing surface. Preserve the
  // same UTF-16 order as Array.sort and avoid a sort buffer and group map
  // when the parcel is known to be a single miscibility group.
  if (keys.length === 2) {
    const a = keys[0]!,
      b = keys[1]!
    if (a > b) {
      keys[0] = b
      keys[1] = a
    }
    if (
      map[a]! > 0 &&
      map[b]! > 0 &&
      FLUIDS[a]?.kind === 'liquid' &&
      FLUIDS[b]?.kind === 'liquid' &&
      groupOf(a) === groupOf(b)
    ) {
      const first = keys[0]!,
        second = keys[1]!
      return [layer({ [first]: map[first]!, [second]: map[second]! }, temp)]
    }
  } else {
    // Tiny mixtures dominate the phase boundary. Insertion sort uses the
    // same UTF-16 order as Array.sort without creating a temporary array.
    if (keys.length <= 8) {
      for (let i = 1; i < keys.length; i++) {
        const key = keys[i]!
        let j = i
        while (j > 0 && keys[j - 1]! > key) {
          keys[j] = keys[j - 1]!
          j--
        }
        keys[j] = key
      }
    } else keys.sort()
  }
  const grouped = new Map<string, Amounts>()
  for (const key of keys) {
    const n = map[key]!
    if (!(n > 0) || FLUIDS[key]?.kind !== 'liquid') continue
    const group = groupOf(key)
    let f = grouped.get(group)
    if (!f) grouped.set(group, (f = {}))
    f[key] = n
  }
  const layers: LiquidLayer[] = []
  for (const f of grouped.values()) layers.push(layer(f, temp))
  if (layers.length === 2) {
    if (byDensity(layers[0]!, layers[1]!) > 0) {
      const first = layers[0]!
      layers[0] = layers[1]!
      layers[1] = first
    }
    return layers
  }
  return layers.length > 1 ? layers.sort(byDensity) : layers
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
