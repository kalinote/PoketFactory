import type { Tank } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { P_ATM_BAR, TANK_CAP_L } from '@/data/balance'
import { FLUIDS, SOLUTIONS, saturationPressure } from '@/data/fluids'
import { SUBSTANCES } from '@/data/substances'
import { phaseCapacity } from './mixing'
import { getGasTotal, getLiquidTotal, getFluidTotal } from './properties'

function set(map: Amounts, key: string, value: number) {
  if (value < 1e-10) delete map[key]
  else map[key] = value
}

const absorption = Object.entries(SOLUTIONS).flatMap(([key, s]) =>
  s.absorption ? [{ key, solvent: s.solvent, ...s.absorption }] : [],
)

// Linear solubility in partial pressure, solved with a finite gas supply.
// Loaded solvent represents both components, also while in a pipe or save.
export function exchangeSolutes(b: Tank, dt: number, capacity: number, area: number) {
  const f = b.fluids
  for (const a of absorption) {
    const loaded = f[a.key] ?? 0,
      fresh = f[a.solvent] ?? 0,
      free = f[a.gas] ?? 0
    if (!loaded && (!fresh || !free || b.ventOpen)) continue
    const space = Math.max(80, (b._capL ?? TANK_CAP_L) - getLiquidTotal(f) - getFluidTotal(b.frozen ?? {}))
    const solvent = fresh + loaded,
      def = FLUIDS[a.solvent]
    if (!def) continue
    const ratio =
      b.ventOpen || b.temp >= def.boilC || b.temp <= def.meltC
        ? 0
        : (((a.affinity * Math.exp((25 - b.temp) / a.tempScale) * solvent) / space) * (b.temp + 273.15)) /
          298.15
    const target = Math.min(solvent * a.slPerL, ((free + loaded * a.slPerL) * ratio) / (1 + ratio))
    const rate = (target - loaded * a.slPerL) * (1 - Math.exp(-a.rate * area * dt))
    const room = Math.max(0, phaseCapacity(b, 'gas') - getGasTotal(f))
    const moved = Math.min(free, fresh * a.slPerL, Math.max(-room, -loaded * a.slPerL, rate))
    if (Math.abs(moved) < 1e-8) continue
    set(f, a.solvent, fresh - moved / a.slPerL)
    set(f, a.key, loaded + moved / a.slPerL)
    set(f, a.gas, free - moved)
    b.temp += (moved * a.heat) / capacity
    b.lastPhaseEvent = (moved > 0 ? '溶解 ' : '析出 ') + FLUIDS[a.gas]?.formula
    if (b.thermal) b.thermal.separation = { contact: area, gas: a.gas, absorbedSL: moved / dt }
  }
}

interface Component {
  id: string
  liquid: string
  gas: string
  slPerL: number
  vaporization: number
}

// Ideal flash. Standard litres stand in for moles in both phases. Solve
// Rachford-Rice for all volatile components sharing an ideal-mixing group.
export function distill(
  b: Tank,
  dt: number,
  capacity: number,
  area: number,
  rules: readonly Component[],
  gasSL: number,
  headspace: number,
  maxBar: number,
) {
  const f = b.fluids
  const components = rules.flatMap((r) => {
    const vapor = f[r.gas] ?? 0
    const total = vapor + (f[r.liquid] ?? 0) * r.slPerL
    const s = SUBSTANCES[r.id]
    return s && total > 0 ? [{ ...r, s, vapor, total, k: 1, delta: 0 }] : []
  })
  if (components.length < 2) return
  const total = components.reduce((n, c) => n + c.total, 0)
  // No phase change below the bubble point if there is no vapour to
  // condense. Increasing the head pressure can only raise the bubble point.
  if (
    components.every((c) => c.vapor === 0) &&
    components.reduce((sum, c) => sum + c.total * saturationPressure(c.s, b.temp), 0) <= total * P_ATM_BAR
  )
    return
  function flash(t: number, p: number) {
    let bubble = 0,
      dew = 0
    for (const c of components) {
      c.k = Math.max(1e-15, saturationPressure(c.s, t) / p)
      bubble += c.total * c.k
      dew += c.total / c.k
    }
    let beta = 0
    if (bubble > total) {
      if (dew <= total) beta = 1
      else {
        let low = 0,
          high = 1
        for (let i = 0; i < 32; i++) {
          const trial = (low + high) / 2
          let residual = 0
          for (const c of components) residual += (c.total * (c.k - 1)) / (1 + trial * (c.k - 1))
          if (residual > 0) low = trial
          else high = trial
        }
        beta = (low + high) / 2
      }
    }
    let heat = 0
    for (const c of components) {
      const fraction = beta === 1 ? 1 : (beta * c.k) / (1 - beta + beta * c.k)
      c.delta = (c.total * fraction - c.vapor) / c.slPerL
      heat += c.delta * c.vaporization
    }
    return heat
  }
  // Solve heat first, then pressure. Trial splits update only scratch values.
  function equilibrium(p: number) {
    let low = Math.min(b.temp, 0),
      high = Math.max(b.temp, 600)
    for (let i = 0; i < 43; i++) {
      const mid = (low + high) / 2
      if ((mid - b.temp) * capacity + flash(mid, p) > 0) high = mid
      else low = mid
    }
    const temp = (low + high) / 2,
      heat = flash(temp, p)
    let dv = 0,
      dl = 0,
      volume = 0
    for (const c of components) {
      dv += c.delta * c.slPerL
      dl += c.delta
      volume += Math.abs(c.delta)
    }
    const measured = ((gasSL + dv) * (temp + 273.15)) / 298.15 / Math.max(80, headspace + dl)
    return { measured, dv, dl, volume, heat }
  }
  let split = equilibrium(P_ATM_BAR)
  if (split.measured > P_ATM_BAR) {
    let low = P_ATM_BAR,
      high = maxBar + P_ATM_BAR
    for (let i = 0; i < 28; i++) {
      const mid = (low + high) / 2
      split = equilibrium(mid)
      if (split.measured > mid) low = mid
      else high = mid
    }
  }
  const { dv, dl, volume, heat } = split
  if (volume > 1e-10) {
    const room = phaseCapacity(b, 'gas') - getGasTotal(f),
      empty = phaseCapacity(b, 'liquid') - getLiquidTotal(f)
    const factor = Math.max(
      0,
      Math.min(1, (0.42 * area * dt) / volume, dv > 0 ? room / dv : 1, dl < 0 ? empty / -dl : 1),
    )
    if (factor > 0) {
      for (const c of components) {
        set(f, c.liquid, (f[c.liquid] ?? 0) - c.delta * factor)
        set(f, c.gas, c.vapor + c.delta * c.slPerL * factor)
      }
      b.temp -= (heat * factor) / capacity
      b.boilingNow = dv > 0
      b.lastPhaseEvent = dv > 0 ? '混液蒸馏' : '混合蒸气冷凝'
    }
  }
  const gas = components.reduce((n, c) => n + (f[c.gas] ?? 0), 0)
  if (b.thermal && gas > 0.001) {
    const vaporFractions = Object.fromEntries(components.map((c) => [c.gas, (f[c.gas] ?? 0) / gas]))
    b.thermal.separation = {
      ...b.thermal.separation,
      contact: area,
      vaporFractions,
      // Legacy telemetry field. It has no role in the equilibrium calculation.
      methanolFraction: vaporFractions.ch3oh_vapor,
    }
  }
}
