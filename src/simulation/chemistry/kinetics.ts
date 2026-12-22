import { isChamber } from '@/buildings/guards'
import type { Chamber, Tank } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { P_ATM_BAR, TANK_CAP_L, CHAMBER_BASE_VOL_L } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { EMERGENT_RULES, type ProcessRule, type Reaction } from '@/data/reactions'
import { getFluidTotal, getLiquidTotal } from '../fluid/properties'

type Vessel = Chamber | Tank

export function gasInventory(b: Vessel) {
  const gas: Amounts = {}
  if (isChamber(b)) {
    for (const map of [b.gasesIn, b.gasOutBuf])
      for (const [k, v] of Object.entries(map)) gas[k] = (gas[k] ?? 0) + v
  } else {
    for (const [k, v] of Object.entries(b.fluids)) if (FLUIDS[k]?.kind === 'gas') gas[k] = v
  }
  return gas
}

// Standard volumes approximate mole counts. A short residence at high
// throughput reduces the fraction that can reach the reacting surface.
export function contact(b: Vessel, gas: Amounts, area: number, flow: number, volume?: number) {
  const total = getFluidTotal(gas)
  const temp = isChamber(b) ? b.chamberTemp : b.temp
  const space = isChamber(b)
    ? (volume ?? CHAMBER_BASE_VOL_L)
    : Math.max(80, (b._capL ?? TANK_CAP_L) - getLiquidTotal(b.fluids) - getFluidTotal(b.frozen ?? {}))
  const pressure = Math.min(
    (isChamber(b) ? b.chamberPress : b.gasPress) + P_ATM_BAR,
    (total / space) * Math.max(0.1, (temp + 273.15) / 298.15),
  )
  const partial: Amounts = {}
  for (const [k, v] of Object.entries(gas)) if (v > 0) partial[k] = (pressure * v) / total
  const residence = flow > 0 ? total / flow : Infinity
  if (b.thermal) b.thermal.kinetics = { area, residence, partial }
  return area * (1 - Math.exp(-residence * 1.8))
}

// Midpoint affinity: after a whole batch the opposite operation tests the
// same midpoint. A small neutral band prevents alternating at equilibrium.
function shiftAllowed(gas: Amounts, temp: number, rule: ProcessRule) {
  if (!rule.shift) return true
  const sign = rule.shift === 'forward' ? 1 : -1
  const half = (sign * (rule.gasInputs?.co ?? rule.gasInputs?.co2 ?? 0)) / 2
  const reactants = ((gas.co ?? 0) - half) * ((gas.steam ?? 0) - half)
  const products = ((gas.co2 ?? 0) + half) * ((gas.h2 ?? 0) + half)
  const equilibrium = Math.exp(4900 * (1 / (temp + 273.15) - 1 / 1000))
  return sign * (reactants * equilibrium - products) > 0.05 * (reactants * equilibrium + products)
}

function contains(stock: Amounts, required?: Amounts | null) {
  return !required || Object.entries(required).every(([k, n]) => (stock[k] ?? 0) >= n)
}

// Order by limiting reagent and partial pressure, then a stable id. Existing
// batch reservations remain indivisible; continuous coal reactions share feed.
export function rankedBatches(b: Vessel, catalyst = 1, rules: readonly ProcessRule[] = EMERGENT_RULES) {
  const chamber = isChamber(b)
  const gas = gasInventory(b)
  const temp = chamber ? b.chamberTemp : b.temp
  const liquid = chamber ? { water: b.waterInL, ch3oh: b.ch3ohInL } : b.fluids
  const solids: Amounts = {}
  for (const s of b.solids) solids[s.type] = (solids[s.type] ?? 0) + 1
  const routes: { rule: ProcessRule; score: number }[] = []
  for (const rule of rules) {
    if (rule.useBoilPoint || (chamber && rule.coalBed)) continue
    if (
      !contains(solids, rule.solidInputs) ||
      !contains(liquid, rule.liquidInputs) ||
      !contains(gas, rule.gasInputs)
    )
      continue
    if (rule.maxGasIn && Object.entries(rule.maxGasIn).some(([k, max]) => (gas[k] ?? 0) >= max)) continue
    if (!shiftAllowed(gas, temp, rule)) continue
    let score = rule.isPhysical ? 0.3 : 1
    if (rule.gasInputs) {
      let limiting = Infinity
      for (const [k, n] of Object.entries(rule.gasInputs)) {
        const p = b.thermal?.kinetics?.partial[k] ?? 0
        limiting = Math.min(limiting, ((gas[k] ?? 0) / n) * (1 + p / (1 + p)))
      }
      score *= Math.sqrt(limiting)
    }
    if (rule.coalBed === 'lean' || rule.coalBed === 'rich') {
      const oxygen = (gas.o2 ?? 0) / (1020 * (solids.coal ?? 1))
      score *= rule.coalBed === 'lean' ? 0.65 / oxygen : 1
    }
    if (rule.catalytic) score *= catalyst
    routes.push({ rule, score })
  }
  return routes.sort((a, b) => b.score - a.score || a.rule.id.localeCompare(b.rule.id)).map((r) => r.rule)
}

export function batchSpeed(b: Vessel, rule: Reaction, speed: number, catalyst = 1) {
  const kinetics = b.thermal?.kinetics
  if (rule.isPhysical) return 1
  if (rule.catalytic) {
    speed *= catalyst
    if (kinetics) kinetics.catalyzed = catalyst > 1
  }
  if (!rule.gasInputs || !kinetics) return speed
  // Include the reserved charge so that starting a batch cannot starve it.
  let inert = 0
  for (const [k, v] of Object.entries(gasInventory(b))) {
    if (!rule.gasInputs[k] && !rule.gasOutputs?.[k]) inert += v
  }
  const charge = getFluidTotal(rule.gasInputs)
  // Exhaust cannot wash a solid charge out of the vessel.
  const retention = rule.solidInputs ? 1 : 1 - 0.65 * Math.exp(-kinetics.residence * 1.8)
  return speed * Math.sqrt(charge / (charge + inert)) * retention
}
