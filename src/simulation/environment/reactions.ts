import type { GameState } from '@/core/types/game'
import type { AirFlow } from '@/core/types/air'
import { EMERGENT_RULES, type ProcessRule } from '@/data/reactions'
import { P_ATM_BAR } from '@/data/balance'
import { drivingForce, indexRules, rankRoutes } from '../chemistry/routes'
import { ignitionConditions } from '../thermal/process'
import { airStock, readAir, scaleMixture, setAirStock } from './air'

// A free parcel has neither a liquid/solid receiver nor a catalytic surface.
// Only use paths whose entire output can stay in the gas inventory.
export function atmosphericPaths(rules: readonly ProcessRule[]) {
  return indexRules(
    rules.filter(
      (r) =>
        !r.isPhysical &&
        r.gasInputs &&
        r.gasOutputs &&
        !r.contact &&
        !r.surface &&
        !r.liquidInputs &&
        !r.solidInputs &&
        !r.primaryOutput &&
        !r.solidOutputs?.length &&
        !r.liquidOutputs &&
        !r.machine,
    ),
  )
}
const paths = atmosphericPaths(EMERGENT_RULES)
export const airActivation = Math.min(
  ...Array.from(paths.values())
    .flat()
    .map((r) => r.minTempC),
)

export function reactAir(game: GameState, id: number, dt: number, flow: AirFlow, index = paths) {
  const air = readAir(game, id)
  if (!air.capacity || !(dt > 0)) return
  const gas = airStock(air)
  const partial = scaleMixture(air.fractions, air.pressure)
  const state = {
    gas,
    partial,
    temp: air.temp,
    pressure: air.pressure - P_ATM_BAR,
    liquid: {},
    solids: {},
    area: 1,
    catalyst: 1,
    surface: false,
  }
  // Same ordering and equilibrium test as in a vessel. Here the charge can
  // be fractional, because this volume has no batching or reserved stock.
  for (const rule of rankRoutes(state, index, true).rules) {
    const { minTemp: threshold, cold, low } = ignitionConditions(rule, air.temp, state.pressure)
    if (cold || low) continue
    let limit = Infinity,
      contact = 1
    for (const [k, n] of Object.entries(rule.gasInputs ?? {})) {
      limit = Math.min(limit, (gas[k] ?? 0) / n)
      contact = Math.min(contact, Math.sqrt(Math.max(0, (partial[k] ?? 0) / 0.1)))
    }
    if (rule.heatPerBatch < 0)
      limit = Math.min(limit, (air.capacity * Math.max(0, air.temp - threshold)) / -rule.heatPerBatch)
    const extent = Math.min(limit, (dt / rule.duration) * contact * drivingForce(state, rule))
    if (!(extent > 0)) continue
    for (const [k, n] of Object.entries(rule.gasInputs ?? {}))
      gas[k] = Math.max(0, (gas[k] ?? 0) - n * extent)
    for (const [k, n] of Object.entries(rule.gasOutputs ?? {})) gas[k] = (gas[k] ?? 0) + n * extent
    flow.reaction = rule.id
    flow.heat = extent * rule.heatPerBatch
    setAirStock(game, id, gas, air.temp + flow.heat / air.capacity)
    return
  }
}
