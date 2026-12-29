import { salts, retainedVolume } from './solids'
import { assign, saltTransfers, transferSalt, availableSolvent, splitSolvent } from './solutions'
import { addAmounts, liquidLayers } from './liquids'
import { gasPressure } from '../thermal/physics'
import { liquidActivity } from './balance'
import { limitToEquilibrium, phaseBoundary, saturationBar, surfaceRate } from '../thermal/phase'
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
  getGasTotal,
  getLiquidTotal,
  getMaxBarForType,
  getPhaseSubMap,
} from './properties'

import { vessels, type VesselSpec } from '@/data/vessels'
import { PHASE_RULES } from '@/data/phase'
import { fusionBatches, planFusion } from './fusion'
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
  if (left <= 0) delete map[key]
  else map[key] = left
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
  // Re-evaluate the same finite salt inventory when solvent enters,
  // or temperature crosses a solubility boundary.
  if (b.frozen || Object.keys(pool).some((k) => salts.has(k))) {
    const room = Math.max(0, cap - getLiquidTotal(pool) - retainedVolume(frozen))
    for (const { rule: r, n } of saltTransfers(pool, frozen, b.temp, room).moves) {
      if (!n) continue
      const key = r.key
      transferSalt(key, pool, n)
      assign(frozen, key, (frozen[key] ?? 0) - n)
      b.temp += (n * r.heat) / capacity
      b.lastPhaseEvent = FLUIDS[key]!.name + (n > 0 ? '溶解' : '析出')
    }
  }
  let occupied = getLiquidTotal(pool) + retainedVolume(frozen)
  let gas = getGasTotal(pool) + (tank ? reservedGas(b) : 0)
  const mixtures = tank ? flashGroups.filter((g) => mixingGroup(pool, g)) : []
  // A short pipe can flash its entire charge. Tanks exchange across a limited surface.
  const rate = spec.phaseRate * dt
  const headspace = (deltaL: number) => Math.max(spec.minHeadspaceL, cap - occupied + deltaL)
  // A continuous column can be under suction at its crest. Retain the
  // previous hydraulic boundary for the flash calculation. Tanks and
  // ordinary free-draining lines keep their atmospheric lower bound.
  const floor = !tank && b.head?.filled ? Math.max(-P_ATM_BAR, Math.min(0, b.pressure)) : 0
  const pressure = (sl: number, temp = b.temp, deltaL = 0) =>
    Math.min(maxBar, Math.max(floor, gasPressure(sl, headspace(deltaL), temp) - P_ATM_BAR))
  const gauge = () => (tank ? pressure(gas) : Math.max(pressure(gas), b.pressure || 0))
  const absolute = () => gauge() + P_ATM_BAR
  const batches = [
    ...fusionBatches(pool, b.temp, absolute, 1, 0.05),
    ...fusionBatches(frozen, b.temp, absolute, -1, 0.05),
  ]
  for (const batch of batches) {
    const plan = planFusion(batch, b.temp, capacity, rate)
    if (!plan) continue
    const freeze = batch.sign > 0
    const [from, to] = freeze ? [pool, frozen] : [frozen, pool]
    for (const { rule, stock } of batch.parts) {
      const moved = stock * plan.fraction
      debit(from, rule.liquid, moved)
      to[rule.liquid] = (to[rule.liquid] ?? 0) + moved
    }
    b.temp = plan.temp
    b.lastPhaseEvent = batch.parts.map((p) => p.rule.name).join('、') + (freeze ? '凝固' : '熔化')
  }
  for (const rule of PHASE_RULES) {
    const { id, liquid, gas: vapor, vaporization, slPerL } = rule
    const available = availableSolvent(pool, liquid)
    if (!available && !pool[vapor]) continue
    const totalP = gauge()
    const { boilC } = getFluidPhasePoints(id, totalP)
    const change = (event: string, q: number) => {
      b.temp += q / capacity
      b.lastPhaseEvent = rule.name + event
    }
    if (mixtures.length && mixtures.some((g) => g.includes(rule))) continue
    const vaporSL = pool[vapor] ?? 0

    const critical = FLUIDS[vapor].critTempC ?? Infinity
    const limit = phaseBoundary(rule, totalP + P_ATM_BAR, b.temp)
    if (limit && available) {
      b.lastPhaseEvent = rule.name + ' · ' + limit
      continue
    }
    // Total pressure suppresses boiling. Only this vapour's partial pressure
    // promotes condensation. Use the game's atmospheric reference at low fill.
    const boiling = Math.min(critical, boilC)
    const triple = SUBSTANCES[id].triplePBar ?? 0
    // Pure charge: the original vessel has a minimum external load of
    // one atmosphere. With a carrier use the real partial pressure, even
    // below 1 bar. Trace vapour in an inert gas does not all condense.
    const carrier = getGasTotal(pool) - vaporSL > 1e-7
    const partial = (n: number, temp = b.temp, dl = 0) =>
      carrier ? gasPressure(n, headspace(dl), temp) : pressure(n, temp, dl) + P_ATM_BAR
    const partialP = partial(vaporSL)
    const dew = Math.min(critical, getFluidPhasePoints(id, partialP - P_ATM_BAR).boilC)
    const exposed =
      tank && carrier && !b.ventOpen && available && cap > occupied
        ? liquidLayers(pool, b.temp).at(-1)
        : undefined
    const activity = exposed ? (liquidActivity(exposed.fluids)[liquid] ?? 0) : 0
    const equilibrium = activity * saturationBar(rule, b.temp)
    const evaporation = surfaceRate(equilibrium - partialP, equilibrium) * dt * exposure
    const boil = b.temp > boiling + 0.1
    if (available && (boil || evaporation > 0)) {
      const room = Math.max(0, (maxBar + 1) * headspace(0) - gas)
      const max = Math.min(
        available,
        rate,
        room / slPerL,
        boil ? (capacity * (b.temp - boiling)) / vaporization : evaporation,
      )
      const amount = limitToEquilibrium(max, (l) => {
        const split = l > (pool[liquid] ?? 0) ? splitSolvent({ ...pool }, liquid, l) : undefined
        const freed = l - (split?.expansion ?? 0)
        const extra = split ? getGasTotal(split.gases) : 0
        if (occupied - freed > cap + 1e-9 || gas + l * slPerL + extra > (maxBar + 1) * headspace(freed))
          return false
        const temp = b.temp - (l * vaporization + (split?.heat ?? 0)) / capacity
        if (!boil)
          return (
            temp >= -273 && partial(vaporSL + l * slPerL, temp, freed) <= activity * saturationBar(rule, temp)
          )
        const p = pressure(gas + l * slPerL + extra, temp, freed)
        return temp >= Math.min(critical, getFluidPhasePoints(id, p).boilC) - 1e-8
      })
      if (amount <= 0) continue
      const split = splitSolvent(pool, liquid, amount)
      addAmounts(frozen, split.deposits)
      addAmounts(pool, split.gases)
      gas += getGasTotal(split.gases)
      pool[vapor] = (pool[vapor] ?? 0) + amount * slPerL
      occupied -= amount - split.expansion
      gas += amount * slPerL
      change('汽化', -amount * vaporization - split.heat)
      if (tank) {
        b.boilingNow = boil
        if (SUBSTANCES[id].legacyBoilRule && !b.activeRuleId) b.lastRuleId = SUBSTANCES[id].legacyBoilRule
      }
    } else if (
      vaporSL &&
      partialP >= triple &&
      b.temp < dew - 0.1 &&
      b.temp < critical &&
      partialP >= saturationBar(rule, b.temp)
    ) {
      // Diffusion through the other gases slows condensation in narrow pipes.
      const exposed =
        !tank && gas > vaporSL + 1e-6 ? Math.min(vaporSL, Math.max(0.5, vaporSL * 0.35) * dt) : vaporSL
      const max = Math.min(exposed / slPerL, rate, cap - occupied, (capacity * (dew - b.temp)) / vaporization)
      const amount = limitToEquilibrium(max, (l) => {
        const temp = b.temp + (l * vaporization) / capacity
        const p = partial(vaporSL - l * slPerL, temp, -l)
        return p >= triple && temp < critical && p + 1e-8 >= saturationBar(rule, temp)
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
        cap - getLiquidTotal(pool) - retainedVolume(frozen),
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
