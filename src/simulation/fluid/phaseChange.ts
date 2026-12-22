import { isTankBuilding } from '@/buildings/guards'
import type { Container } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { P_ATM_BAR } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { SUBSTANCES } from '@/data/substances'
import { exchangeSolutes, distill } from './separation'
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

import { vessels, type VesselSpec } from '@/data/vessels'
import { PHASE_RULES } from '@/data/phase'
export { PHASE_RULES }

const groups = new Map<string, typeof PHASE_RULES>()
for (const rule of PHASE_RULES) {
  const group = FLUIDS[rule.liquid].flashGroup
  if (group) groups.set(group, [...(groups.get(group) ?? []), rule])
}
const flashGroups = [...groups.values()].filter((g) => g.length > 1)
function mixingGroup(pool: Amounts, group: typeof PHASE_RULES) {
  let found = false
  for (const { liquid, gas } of group)
    if (pool[liquid] || pool[gas]) {
      if (found) return true
      found = true
    }
  return false
}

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

export function exchangePhases(
  b: Container,
  dt: number,
  capacity: number,
  exposure = 1,
  spec: VesselSpec = vessels[b.type],
) {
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
  if (tank) exchangeSolutes(b, dt, capacity, exposure)
  const frozen = b.frozen ?? {}
  const cap = (tank && b._capL) || getFluidCap(b.type)
  const maxBar = (tank && b._maxBar) || getMaxBarForType(b.type)
  let occupied = getLiquidTotal(pool) + getFluidTotal(frozen)
  let gas = getGasTotal(pool) + (tank ? reservedGas(b) : 0)
  const mixtures = tank ? flashGroups.filter((g) => mixingGroup(pool, g)) : []
  // A short pipe can flash its entire charge. Tanks exchange across a limited surface.
  const rate = spec.phaseRate * dt
  for (const rule of PHASE_RULES) {
    const { id, liquid, gas: vapor, fusion, vaporization, slPerL } = rule
    if (!pool[liquid] && !pool[vapor] && !frozen[liquid]) continue
    const headspace = (deltaL: number) => Math.max(spec.minHeadspaceL, cap - occupied + deltaL)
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
    if (mixtures.length && mixtures.some((g) => g.includes(rule))) continue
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
        if (SUBSTANCES[id].legacyBoilRule && !b.activeRuleId) b.lastRuleId = SUBSTANCES[id].legacyBoilRule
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
    for (const group of mixtures) {
      distill(
        b,
        dt,
        capacity,
        exposure,
        group,
        getGasTotal(pool) + reservedGas(b),
        cap - getLiquidTotal(pool) - getFluidTotal(frozen),
        maxBar,
      )
    }
    if (b.thermal) b.thermal.phase = (b.temp - start) / dt
  } else if (getGasTotal(pool) && getLiquidTotal(pool)) {
    const mobile = initialKind ?? 'gas'
    b.held = getPhaseSubMap(pool, mobile === 'gas' ? 'liquid' : 'gas')
    b.fluids = getPhaseSubMap(pool, mobile)
  }
}
