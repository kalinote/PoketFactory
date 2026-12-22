import type { Chamber } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { EMERGENT_RULES, type ProcessRule } from '@/data/reactions'
import { planSurface } from '../../chemistry/surface'
import {
  takeGas,
  setSurfaceRemainder,
  surfaceRemainder,
  countSolids,
  addStock,
} from '../../chemistry/inventory'
import { getFluidTotal } from '../../fluid/properties'
import { applyProcessHeat } from '../process'
import type { ChamberStep } from './context'

const paths = EMERGENT_RULES.filter((r) => r.surface)
const activeSolids = new Set(paths.flatMap((r) => Object.keys(r.solidInputs ?? {})))
export function surfaceInventory(b: Chamber) {
  const solids = countSolids(b)
  let total = 0
  for (const key of activeSolids) {
    solids[key] = (solids[key] ?? 0) + surfaceRemainder(b, key)
    total += solids[key]
  }
  return { solids, total }
}

export function reactSurface(
  b: Chamber,
  gas: Amounts,
  solids: Amounts,
  exposure: number,
  dt: number,
  stats: ChamberStep['cStats'],
  capacity: number,
  rules: readonly ProcessRule[] = paths,
) {
  const kinetics = b.thermal?.kinetics
  if (!kinetics) return
  const plan = planSurface(
    {
      solids,
      gas,
      partial: kinetics.partial,
      temp: b.chamberTemp,
      capacity,
      exposure,
      speed: stats.speedMult,
      catalyst: stats.catalystMult,
      tempReduction: stats.tempReduction,
      room: stats.gasOutBlock - getFluidTotal(b.gasOutBuf),
    },
    dt,
    rules,
  )
  if (!plan) return
  for (const [key, n] of Object.entries(plan.solids)) {
    let remaining = surfaceRemainder(b, key)
    const used = n * plan.scale
    while (remaining + 1e-12 < used) {
      const i = b.solids.findIndex((s) => s.type === key)
      if (i < 0) break
      b.solids.splice(i, 1)
      remaining++
    }
    setSurfaceRemainder(b, key, Math.max(0, remaining - used))
  }
  for (const [key, n] of Object.entries(plan.gas)) takeGas(b, key, n * plan.scale)
  addStock(b.gasOutBuf, plan.products, plan.scale)
  let leading = 0
  kinetics.shares = {}
  for (const { rule, amount } of plan.paths) {
    kinetics.shares[rule.id] = amount / plan.progress
    if (rule.catalytic && stats.catalystMult > 1) kinetics.catalyzed = true
    if (rule.surface?.branch) b.combustingNow = true
    else b.gasifyingNow = true
    if (amount > leading && !b.activeRuleId) {
      leading = amount
      b.lastRuleId = rule.id
    }
  }
  applyProcessHeat(b, plan.heat * plan.scale, dt)
  b.gasOutTemp = b.chamberTemp
}

// Compatibility entry for the original single-feed simulation probes.
export function reactCoalBed(
  b: Chamber,
  gas: Amounts,
  coal: number,
  exposure: number,
  dt: number,
  stats: ChamberStep['cStats'],
  capacity: number,
  rules: readonly ProcessRule[] = paths,
) {
  reactSurface(b, gas, { coal }, exposure, dt, stats, capacity, rules)
}
