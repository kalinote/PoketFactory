import { METRIC, type WorldScale } from '@/data/scale'
import type { Amounts, FluidKind } from '@/core/types/material'
import type { Generator, Motor } from '@/data/components'
import { P_ATM_BAR } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'

// Signed heat from A to B. The cap is the energy needed to equalise their
// temperatures. A finite contact can never drive them past one another.
export function contactHeat(diff: number, a: number, b: number, conductance: number, dt: number, limit = 1) {
  if (!(a > 0 && b > 0 && conductance > 0 && dt > 0)) return 0
  const reduced = (a * b) / (a + b)
  const transfer =
    limit === 1
      ? reduced * -Math.expm1((-conductance * dt) / reduced)
      : Math.min(limit * reduced, conductance * dt)
  return diff * transfer
}

export const FLUID_HEAT_SCALE = 0.15
export function componentHeat(n: number, f: { density: number; cp: number }) {
  return n * 1000 * f.density * f.cp
}

export function fluidHeatCapacity(map: Amounts, contact?: Record<FluidKind, number>) {
  let heat = 0
  for (const key in map) {
    const f = FLUIDS[key]
    if (f) heat += componentHeat(map[key] ?? 0, f) * (contact?.[f.kind] ?? 1)
  }
  return heat
}

// Shared game heat scale for a batch of fluid. SL and L become grams
// through the density of that specific phase, before averaging temperatures.
export function mixtureCapacity(amounts: Amounts | null | undefined) {
  return amounts ? fluidHeatCapacity(amounts) * FLUID_HEAT_SCALE : 0
}

export function mixedTemperature(
  initial: number,
  current: Amounts,
  feed: number,
  source: Amounts,
  fraction: number,
  stationaryCapacity = 0,
  capacity: (map: Amounts) => number = mixtureCapacity,
) {
  if (initial === feed || fraction <= 0) return initial
  const before = stationaryCapacity + capacity(current)
  const added = capacity(source) * fraction
  if (!added) return initial
  if (!before) return feed
  return initial + (feed - initial) * (added / (before + added))
}

export function gasResponse(map: Amounts, total: number, throttle = false) {
  if (total <= 0) return 0
  let response = 0
  for (const [key, v] of Object.entries(map)) {
    const f = FLUIDS[key]
    if (!f || f.kind !== 'gas') continue
    response += (v / total) * (throttle ? (f.jouleThomson ?? 0) : (f.gamma - 1) / f.gamma)
  }
  return response
}

export function adiabaticC(inlet: number, pIn: number, pOut: number, exponent: number) {
  const ratio = Math.max(0.05, pOut + P_ATM_BAR) / Math.max(0.05, pIn + P_ATM_BAR)
  return Math.max(1, inlet + 273.15) * Math.pow(ratio, exponent) - 273.15
}

// Gameplay conversion scales, shared between the forward and reverse paths.
// A 5:1 compression stroke at 25 °C on a reference gas with 1.1908 J/(SL·K)
// and gamma 1.4 requires 25.5 kW of shaft work at 520 SL/s.
const gasWork = 25.5 / (520 * 1.1908 * 298.15 * (Math.pow(5, 2 / 7) - 1))
const hydraulicWork = 0.25

// Gameplay kW per (L/s · bar). A 15 kW pump can supply 200 L/s
// at 2.8 bar. Even the 1.25x impeller must recover less work than
// was paid for at the pump (200 * 2.8 * 0.02 * 1.25 = 14 kW).
// This bounds recovery, not the mechanical cost of compression.
const recoverableLiquidWork = 0.02
export interface FlowState {
  map: Amounts
  total: number
  kind: FluidKind
  temp: number
  pressure: number
}

export function compression(
  input: FlowState,
  pOut: number,
  stage: { maxGas: number; maxLiquid: number; maxTemp: number },
  motor: Motor,
  power: number,
) {
  const { map, total, kind, temp, pressure } = input
  const gas = kind === 'gas'
  if (total <= 0 || power <= 0) return { outlet: temp, flow: 0, loadPerUnit: 0, rejectedPerUnit: 0 }
  const ideal = gas ? adiabaticC(temp, pressure, Math.max(pressure, pOut), gasResponse(map, total)) : temp
  const outlet = Math.max(temp, Math.min(stage.maxTemp, ideal))
  // If the outlet temperature is clamped by the aftercooler, the motor
  // still pays for the entire pressure rise. Reject the excess locally.
  const coeff = gas ? (fluidHeatCapacity(map) / total) * gasWork : 0
  const rejectedPerUnit = coeff * Math.max(0, ideal - outlet)
  const specific = gas ? coeff * (ideal - temp) : Math.max(0, pOut - pressure) * hydraulicWork
  const rating = motor.efficiency * motor.ratedKW
  const maxFlow = gas ? stage.maxGas : stage.maxLiquid
  // Friction remains even at equal pressures. A hotter or denser charge
  // needs more work per unit, reducing throughput before either side moves.
  const unitWork = Math.max((rating / maxFlow) * 0.06, specific)
  const flow = Math.min(maxFlow * power, (rating * power) / unitWork)
  return { outlet, flow, loadPerUnit: unitWork / rating, rejectedPerUnit }
}

export function expansion(
  input: FlowState,
  pOut: number,
  throttle: boolean,
  minTemp: number,
  scale: WorldScale = 'legacy',
) {
  const { map, total, kind, temp, pressure } = input
  const drop = Math.max(0, pressure - pOut)
  if (!drop || total <= 0) return { outlet: temp, unitWork: 0 }
  if (kind === 'liquid')
    return {
      outlet: temp,
      unitWork: throttle ? 0 : drop * (scale === METRIC ? recoverableLiquidWork : hydraulicWork),
    }
  if (throttle) return { outlet: Math.max(-273, temp - drop * gasResponse(map, total, true)), unitWork: 0 }
  const outlet = Math.max(Math.min(temp, minTemp), adiabaticC(temp, pressure, pOut, gasResponse(map, total)))
  return { outlet, unitWork: (((temp - outlet) * fluidHeatCapacity(map)) / total) * gasWork }
}

// A hot-flow stage also extracts sensible heat. Its exhaust never gets
// hotter than the inlet and opposing back pressure cannot drive the rotor.
export function hotExpansion(
  input: FlowState,
  back: number,
  stage: { minDrop: number; minTemp: number; minExhaust: number; exhaustFraction: number },
) {
  const { temp, pressure, map, total } = input
  const hot = temp >= stage.minTemp
  const driving = total > 0 && (hot || pressure - back >= stage.minDrop)
  if (!driving) return { outlet: temp, driving, sensible: 0, head: 0 }
  // Divide the actual enthalpy drop between expansion and further heat
  // extraction. Do not count the adiabatic temperature change twice.
  const expanded = expansion(input, back, false, -40)
  const outlet = hot
    ? Math.min(expanded.outlet, Math.max(stage.minExhaust, temp * stage.exhaustFraction + 25))
    : expanded.outlet
  const sensible = (((expanded.outlet - outlet) * fluidHeatCapacity(map)) / total) * gasWork
  const head = expanded.unitWork
  return { outlet, driving, sensible, head }
}

// Shaft power is calculated from the accepted stream. The rotor stores
// unconverted work during spin-up and releases it at the SAME rate on coast.
export function convertWork(work: number, rotor: number, dt: number, part: Generator, upgrade = 1) {
  const cap = part.ratedKW * upgrade
  const available = Math.max(0, work * upgrade)
  const input = Math.min(cap / part.efficiency, available)
  const alpha = part.spinRate ? Math.min(1, part.spinRate * dt) : 1
  const rotorKW = rotor + (input - rotor) * alpha
  const generationKW = rotorKW * part.efficiency
  // Work that cannot enter the rated rotor dissipates at the stage.
  const workKW = rotorKW + (available - input)
  return { rotorKW, workKW, generationKW, heatKW: workKW - generationKW }
}
// One standard litre occupies 1 L at the atmosphere reference state.
// Keep absolute and gauge pressure conversions outside the phase rules.
export function gasPressure(standardLiters: number, volume: number, temp: number) {
  return volume > 0 ? P_ATM_BAR * (standardLiters / volume) * ((temp + 273.15) / 298.15) : 0
}
