import { retainedVolume } from '@/simulation/fluid/solids'
import { chambers, vessels } from '@/data/vessels'
import { isChamber } from '@/buildings/guards'
import type { Amounts } from '@/core/types/material'
import { P_ATM_BAR, TANK_CAP_L, CHAMBER_BASE_VOL_L } from '@/data/balance'
import { gasInventory, liquidInventory, countSolids, addStock, type Reactor as Vessel } from './inventory'
import { indexRules, rankRoutes, drivingForce, type ReactionState } from './routes'
export { gasInventory }
import { EMERGENT_RULES, type ProcessRule, type Reaction } from '@/data/reactions'
import { getFluidTotal, getLiquidTotal } from '../fluid/properties'

// Standard volumes approximate mole counts. A short residence at high
// throughput reduces the fraction that can reach the reacting surface.
export function contact(b: Vessel, gas: Amounts, area: number, flow: number, volume?: number) {
  const total = getFluidTotal(gas)
  const temp = isChamber(b) ? b.chamberTemp : b.temp
  const space = isChamber(b)
    ? (volume ?? CHAMBER_BASE_VOL_L)
    : Math.max(
        vessels[b.type].minHeadspaceL,
        (b._capL ?? TANK_CAP_L) - getLiquidTotal(b.fluids) - retainedVolume(b.frozen),
      )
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

const ruleIndex = indexRules(EMERGENT_RULES)

export function reactionState(b: Vessel, catalyst = 1): ReactionState {
  const chamber = isChamber(b)
  const kinetic = b.thermal?.kinetics
  return {
    solids: countSolids(b),
    liquid: liquidInventory(b),
    gas: gasInventory(b),
    temp: chamber ? b.chamberTemp : b.temp,
    pressure: chamber ? b.chamberPress : b.pressure,
    partial: kinetic?.partial ?? {},
    area: kinetic?.area ?? 1,
    catalyst,
    surface: chamber && chambers[b.type].surface,
  }
}

export function rankedBatches(b: Vessel, catalyst = 1, rules: readonly ProcessRule[] = EMERGENT_RULES) {
  const index = rules === EMERGENT_RULES ? ruleIndex : indexRules(rules)
  if (!isChamber(b) && !b.solids.length && !Object.keys(b.fluids).some((id) => index.has(id))) return []
  const state = reactionState(b, catalyst)
  const result = rankRoutes(state, index)
  if (!result.rules.length && result.blocked && b.thermal) {
    b.thermal.drive = drivingForce(state, result.blocked)
    b.thermal.limit = 'equilibrium'
    b.thermal.candidate = result.blocked.id
  } else if (!result.rules.length && result.contact && b.thermal) {
    b.thermal.limit = 'contact'
    b.thermal.candidate = result.contact.id
  }
  return result.rules
}

// Reconstruct a batch-start comparison from its charge and the products
// already released. Re-evaluate at the current temperature every tick.
function currentDrive(b: Vessel, rule: Reaction) {
  const state = reactionState(b)
  addStock(state.gas, rule.gasOutputs, -b.progress)
  addStock(state.liquid, rule.liquidOutputs, -b.progress)
  addStock(state.gas, rule.gasInputs)
  addStock(state.liquid, rule.liquidInputs)
  return drivingForce(state, rule)
}

export function batchSpeed(b: Vessel, rule: Reaction, speed: number, catalyst = 1) {
  const kinetics = b.thermal?.kinetics
  if (rule.equilibrium) {
    const drive = currentDrive(b, rule)
    if (b.thermal) b.thermal.drive = drive
    if (drive <= 0) return 0
    speed *= Math.min(1, drive / 0.35)
  }
  if (kinetics && !kinetics.area) return 0
  if (
    rule.contact &&
    ((liquidInventory(b)[rule.contact.medium] ?? 0) < rule.contact.minL ||
      (kinetics?.area ?? 1) < rule.contact.minArea)
  )
    return 0
  if (rule.isPhysical) return 1
  if (rule.catalytic) {
    speed *= catalyst
    if (kinetics) kinetics.catalyzed = catalyst > 1
  }
  if (!rule.gasInputs || !kinetics) return speed
  // Include the reserved charge so that starting a batch cannot starve it.
  let inert = 0,
    available = 0
  for (const [k, v] of Object.entries(gasInventory(b))) {
    if (rule.gasInputs[k]) available += v
    else if (!rule.gasOutputs?.[k]) inert += v
  }
  const charge = getFluidTotal(rule.gasInputs)
  // Exhaust cannot wash a solid charge out of the vessel.
  const retention = rule.solidInputs ? 1 : 1 - 0.65 * Math.exp(-kinetics.residence * 1.8)
  // The same mole fraction at higher absolute pressure produces more
  // collisions. Bound the effect once the reaction surface is saturated.
  const pressure = (isChamber(b) ? b.chamberPress : b.gasPress) + P_ATM_BAR
  const contactFraction = b.legacy
    ? charge / (charge + inert)
    : Math.min(1, ((pressure / P_ATM_BAR) * (charge + available)) / (charge + available + inert))
  return speed * Math.sqrt(contactFraction) * retention * Math.sqrt(kinetics.area)
}
