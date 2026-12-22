import type { Tank } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { P_ATM_BAR, TANK_CAP_L } from '@/data/balance'
import { SUBSTANCES } from '@/data/substances'
import { phaseCapacity } from './mixing'
import { getGasTotal, getLiquidTotal, getFluidTotal } from './properties'

function set(map: Amounts, key: string, value: number) {
  if (value < 1e-10) delete map[key]
  else map[key] = value
}

// A litre of loaded solvent carries one litre of water and four standard
// litres of CO2. The single key lets ordinary pipes and saves carry both.
const loading = 4
export function exchangeCO2(b: Tank, dt: number, capacity: number, area: number) {
  const f = b.fluids
  const loaded = f.carbonated_water ?? 0,
    water = f.water ?? 0,
    free = f.co2 ?? 0
  if (!loaded && (!water || !free || b.ventOpen)) return
  const space = Math.max(80, (b._capL ?? TANK_CAP_L) - getLiquidTotal(f) - getFluidTotal(b.frozen ?? {}))
  const solvent = water + loaded
  // Linear solubility in partial pressure, solved with the finite gas supply.
  const ratio =
    b.ventOpen || b.temp >= 100 || b.temp <= 0
      ? 0
      : (((0.8 * Math.exp((25 - b.temp) / 26) * solvent) / space) * (b.temp + 273.15)) / 298.15
  const target = Math.min(solvent * loading, ((free + loaded * loading) * ratio) / (1 + ratio))
  const rate = (target - loaded * loading) * (1 - Math.exp(-0.18 * area * dt))
  const room = Math.max(0, phaseCapacity(b, 'gas') - getGasTotal(f))
  const moved = Math.min(free, water * loading, Math.max(-room, -loaded * loading, rate))
  if (Math.abs(moved) < 1e-8) return
  set(f, 'water', water - moved / loading)
  set(f, 'carbonated_water', loaded + moved / loading)
  set(f, 'co2', free - moved)
  b.temp += (moved * 12) / capacity
  b.lastPhaseEvent = moved > 0 ? '溶解 CO₂' : '析出 CO₂'
  if (b.thermal) b.thermal.separation = { contact: area, absorbedSL: moved / dt }
}

type Pair = { slPerL: number; vaporization: number }
function saturation(id: 'h2o' | 'ch3oh', temp: number) {
  const s = SUBSTANCES[id]
  return P_ATM_BAR * Math.exp((s.dHvap / 8.31446) * (1 / s.boilK - 1 / Math.max(1, temp + 273.15)))
}

// Binary ideal flash. Standard litres represent molar amounts in BOTH
// phases. Reflux enters the same inventory, with its own temperature.
export function distill(
  b: Tank,
  dt: number,
  capacity: number,
  area: number,
  water: Pair,
  alcohol: Pair,
  gasSL: number,
  headspace: number,
  maxBar: number,
) {
  const f = b.fluids
  const steam = f.steam ?? 0,
    vapor = f.ch3oh_vapor ?? 0
  const w = steam + (f.water ?? 0) * water.slPerL
  const m = vapor + (f.ch3oh ?? 0) * alcohol.slPerL
  const z = m / (w + m)
  function flash(t: number, pressure: number) {
    const kw = saturation('h2o', t) / pressure
    const km = saturation('ch3oh', t) / pressure
    const bubble = (1 - z) * kw + z * km
    const dew = (1 - z) / kw + z / km
    // Closed form of the binary Rachford-Rice equation.
    const beta = bubble <= 1 ? 0 : dew <= 1 ? 1 : (1 - bubble) / ((kw - 1) * (km - 1))
    const fraction = (k: number) => (beta === 1 ? 1 : (beta * k) / (1 + beta * (k - 1)))
    const dw = (w * fraction(kw) - steam) / water.slPerL
    const dm = (m * fraction(km) - vapor) / alcohol.slPerL
    const heat = dw * water.vaporization + dm * alcohol.vaporization
    return { dw, dm, heat }
  }
  // At each pressure solve the latent heat balance, then recompute the
  // pressure of that trial split. A nearly full vessel can otherwise
  // overshoot equilibrium and alternate boiling and condensing every tick.
  function equilibrium(p: number) {
    let low = Math.min(b.temp, 0),
      high = Math.max(b.temp, 600)
    for (let i = 0; i < 43; i++) {
      const mid = (low + high) / 2
      if ((mid - b.temp) * capacity + flash(mid, p).heat > 0) high = mid
      else low = mid
    }
    const temp = (low + high) / 2
    const split = flash(temp, p)
    const gas = gasSL + split.dw * water.slPerL + split.dm * alcohol.slPerL
    const measured = (gas * (temp + 273.15)) / 298.15 / Math.max(80, headspace + split.dw + split.dm)
    return { ...split, measured }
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
  const { dw, dm, heat } = split
  const dv = dw * water.slPerL + dm * alcohol.slPerL
  const volume = Math.abs(dw) + Math.abs(dm)
  if (volume > 1e-10) {
    const room = phaseCapacity(b, 'gas') - getGasTotal(f)
    const empty = phaseCapacity(b, 'liquid') - getLiquidTotal(f)
    const factor = Math.max(
      0,
      Math.min(1, (0.42 * area * dt) / volume, dv > 0 ? room / dv : 1, dw + dm < 0 ? empty / (-dw - dm) : 1),
    )
    if (factor > 0) {
      set(f, 'water', (f.water ?? 0) - dw * factor)
      set(f, 'steam', steam + dw * water.slPerL * factor)
      set(f, 'ch3oh', (f.ch3oh ?? 0) - dm * factor)
      set(f, 'ch3oh_vapor', vapor + dm * alcohol.slPerL * factor)
      b.temp -= (heat * factor) / capacity
      b.boilingNow = dv > 0
      b.lastPhaseEvent = dv > 0 ? '混液蒸馏' : '混合蒸气冷凝'
    }
  }
  const gas = (f.steam ?? 0) + (f.ch3oh_vapor ?? 0)
  if (b.thermal && gas > 0.001)
    b.thermal.separation = {
      ...b.thermal.separation,
      contact: area,
      methanolFraction: (f.ch3oh_vapor ?? 0) / gas,
    }
}
