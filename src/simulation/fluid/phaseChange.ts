import { isTankBuilding } from '@/buildings/guards'
import type { Container } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { P_ATM_BAR } from '@/data/balance'
import { FLUIDS, PHASE_PAIRS } from '@/data/fluids'
import { WATER_HEAT_PER_L } from '@/data/reactions'
import { SUBSTANCES } from '@/data/substances'
import { exchangeCO2, distill } from './separation'
import { reservedGas } from '../thermal/process'
import {
  getFluidCap,
  getFluidMapKind,
  getFluidPhasePoints,
  getFluidTotal,
  getGasTotal,
  getLiquidTotal,
  getMaxBarForType,
  getPhaseSubMap,
} from './properties'

// Preserve the game's energy scale and the original water/steam conversion.
// Each transition uses the same latent heat and volume ratio in both directions.
const energyScale = (WATER_HEAT_PER_L * SUBSTANCES.h2o.molarMass) / SUBSTANCES.h2o.dHvap
export const PHASE_RULES = PHASE_PAIRS.map((pair) => {
  const s = SUBSTANCES[pair.id]
  const density = FLUIDS[pair.liquid].density
  const slPerL = 'slPerL' in pair ? pair.slPerL : density / FLUIDS[pair.gas].density
  const scale = (energyScale * density) / s.molarMass
  return {
    ...pair,
    name: s.name,
    fusion: s.dHfus * scale,
    vaporization: s.dHvap * scale,
    slPerL,
  }
})

const waterRule = PHASE_RULES.find((r) => r.liquid === 'water')
const alcoholRule = PHASE_RULES.find((r) => r.liquid === 'ch3oh')

function debit(map: Amounts, key: string, amount: number) {
  const left = (map[key] ?? 0) - amount
  if (left < 1e-10) delete map[key]
  else map[key] = left
}

// Changing the amount of vapour also moves the phase boundary. Stop at
// equilibrium instead of alternating between boiling and condensing each tick.
function limitToEquilibrium(max: number, possible: (amount: number) => boolean) {
  if (max <= 0 || possible(max)) return Math.max(0, max)
  let lo = 0,
    hi = max
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2
    if (possible(mid)) lo = mid
    else hi = mid
  }
  return lo
}

export function exchangePhases(b: Container, dt: number, capacity: number, exposure = 1) {
  const tank = isTankBuilding(b)
  b.lastPhaseEvent = undefined
  if (tank) b.boilingNow = false
  if (dt <= 0) return
  const initialKind = getFluidMapKind(b.fluids)
  const pool = b.fluids
  if (!tank && b.held) {
    for (const [key, amount] of Object.entries(b.held)) pool[key] = (pool[key] ?? 0) + amount
    b.held = undefined
  }
  const start = b.temp
  if (tank) exchangeCO2(b, dt, capacity, exposure)
  const frozen = b.frozen ?? {}
  const cap = (tank && b._capL) || getFluidCap(b.type)
  const maxBar = (tank && b._maxBar) || getMaxBarForType(b.type)
  let occupied = getLiquidTotal(pool) + getFluidTotal(frozen)
  let gas = getGasTotal(pool) + (tank ? reservedGas(b) : 0)
  const mixture = tank && (pool.water || pool.steam) && (pool.ch3oh || pool.ch3oh_vapor)
  // A short pipe can flash its entire charge. Tanks exchange across a limited surface.
  const rate = tank ? 0.42 * dt : 15 * dt
  for (const rule of PHASE_RULES) {
    const { id, liquid, gas: vapor, fusion, vaporization, slPerL } = rule
    if (!pool[liquid] && !pool[vapor] && !frozen[liquid]) continue
    const headspace = (deltaL: number) => Math.max(tank ? 80 : 1, cap - occupied + deltaL)
    const pressure = (sl: number, temp = b.temp, deltaL = 0) =>
      Math.min(maxBar, Math.max(0, (sl / headspace(deltaL)) * ((temp + 273.15) / 298.15) - P_ATM_BAR))
    const totalP = tank ? pressure(gas) : Math.max(pressure(gas), b.pressure || 0)
    const { meltC, boilC } = getFluidPhasePoints(id, totalP)
    const change = (event: string, q: number) => {
      b.temp += q / capacity
      b.lastPhaseEvent = rule.name + event
    }
    // Frozen stock keeps its liquid-equivalent displacement and cannot enter an outlet.
    if (pool[liquid] && b.temp < meltC - 0.05) {
      const amount = Math.min(pool[liquid], rate, (capacity * (meltC - b.temp)) / fusion)
      debit(pool, liquid, amount)
      frozen[liquid] = (frozen[liquid] ?? 0) + amount
      change('凝固', amount * fusion)
    } else if (frozen[liquid] && b.temp > meltC + 0.05) {
      const amount = Math.min(frozen[liquid], rate, (capacity * (b.temp - meltC)) / fusion)
      debit(frozen, liquid, amount)
      pool[liquid] = (pool[liquid] ?? 0) + amount
      change('熔化', -amount * fusion)
    }
    if (mixture && (liquid === 'water' || liquid === 'ch3oh')) continue
    const vaporSL = pool[vapor] ?? 0
    if (!pool[liquid] && !vaporSL) continue
    const critical = FLUIDS[vapor].critTempC ?? Infinity
    // Total pressure suppresses boiling. Only this vapour's partial pressure
    // promotes condensation. Use the game's atmospheric reference at low fill.
    const boiling = Math.min(critical, boilC)
    const partialP = pressure(vaporSL)
    const dew = Math.min(critical, getFluidPhasePoints(id, partialP).boilC)
    const triple = SUBSTANCES[id].triplePBar ?? 0
    if (pool[liquid] && b.temp > boiling + 0.1) {
      const room = Math.max(0, (maxBar + 1) * headspace(0) - gas)
      const max = Math.min(pool[liquid], rate, room / slPerL, (capacity * (b.temp - boiling)) / vaporization)
      const amount = limitToEquilibrium(max, (l) => {
        const temp = b.temp - (l * vaporization) / capacity
        const p = pressure(gas + l * slPerL, temp, l)
        return temp >= Math.min(critical, getFluidPhasePoints(id, p).boilC) - 1e-8
      })
      if (amount <= 0) continue
      debit(pool, liquid, amount)
      pool[vapor] = vaporSL + amount * slPerL
      occupied -= amount
      gas += amount * slPerL
      change('汽化', -amount * vaporization)
      if (tank) {
        b.boilingNow = true
        if (id === 'h2o' && !b.activeRuleId) b.lastRuleId = 'water_vaporization'
      }
    } else if (vaporSL && partialP + P_ATM_BAR >= triple && b.temp < dew - 0.1) {
      // Diffusion through the other gases slows condensation in narrow pipes.
      const exposed =
        !tank && gas > vaporSL + 1e-6 ? Math.min(vaporSL, Math.max(0.5, vaporSL * 0.35) * dt) : vaporSL
      const max = Math.min(exposed / slPerL, rate, cap - occupied, (capacity * (dew - b.temp)) / vaporization)
      const amount = limitToEquilibrium(max, (l) => {
        const temp = b.temp + (l * vaporization) / capacity
        const p = pressure(vaporSL - l * slPerL, temp, -l)
        return p + P_ATM_BAR >= triple && temp <= Math.min(critical, getFluidPhasePoints(id, p).boilC) + 1e-8
      })
      if (amount <= 0) continue
      debit(pool, vapor, amount * slPerL)
      pool[liquid] = (pool[liquid] ?? 0) + amount
      occupied += amount
      gas -= amount * slPerL
      change('冷凝', amount * vaporization)
    }
  }
  b.frozen = Object.keys(frozen).length ? frozen : undefined
  if (tank) {
    if (mixture && waterRule && alcoholRule) {
      distill(b, dt, capacity, exposure, waterRule, alcoholRule, gas, cap - occupied, maxBar)
    }
    if (b.thermal) b.thermal.phase = (b.temp - start) / dt
  } else if (getGasTotal(pool) && getLiquidTotal(pool)) {
    const mobile = initialKind ?? 'gas'
    b.held = getPhaseSubMap(pool, mobile === 'gas' ? 'liquid' : 'gas')
    b.fluids = getPhaseSubMap(pool, mobile)
  }
}
