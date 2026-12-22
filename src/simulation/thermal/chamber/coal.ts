import type { Chamber } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { EMERGENT_RULES, type ProcessRule } from '@/data/reactions'
import { getFluidTotal } from '../../fluid/properties'
import { applyProcessHeat } from '../process'
import type { ChamberStep } from './context'

function debit(map: Amounts, key: string, need: number) {
  const take = Math.min(map[key] ?? 0, need)
  const left = (map[key] ?? 0) - take
  if (left < 1e-9) delete map[key]
  else map[key] = left
  return need - take
}

// All four paths see the same charge. Plan a shared carbon, gas, heat and
// outlet budget before debiting anything. Products become feed next tick.
export function reactCoalBed(
  b: Chamber,
  gas: Amounts,
  coal: number,
  exposure: number,
  dt: number,
  stats: ChamberStep['cStats'],
  capacity: number,
  rules: readonly ProcessRule[] = EMERGENT_RULES,
) {
  const kinetics = b.thermal?.kinetics
  if (!kinetics || exposure <= 0) return
  const oxygen = (gas.o2 ?? 0) / (1020 * coal)
  const rich = b.chamberTemp < 550 ? 1 : Math.min(1, oxygen ** 2)
  const paths: { rule: ProcessRule; weight: number; threshold: number; amount: number }[] = []
  for (const rule of rules) {
    if (!rule.coalBed) continue
    const threshold = rule.minTempC - (rule.catalytic ? stats.tempReduction : 0)
    if (b.chamberTemp < threshold) continue
    const key = rule.coalBed === 'lean' || rule.coalBed === 'rich' ? 'o2' : rule.coalBed
    const p = kinetics.partial[key] ?? 0
    const fraction = rule.coalBed === 'lean' ? 1 - rich : rule.coalBed === 'rich' ? rich : 1
    const weight = ((fraction * p) / (0.35 + p)) * (rule.catalytic ? stats.catalystMult : 1)
    if (weight > 0) paths.push({ rule, weight, threshold, amount: 0 })
  }
  if (!paths.length) return
  paths.sort((a, b) => a.rule.id.localeCompare(b.rule.id))
  const demand: Amounts = {}
  let carbon = 0,
    yieldSL = 0,
    heatNeed = 0,
    floor = 0
  const sum = paths.reduce((s, p) => s + p.weight, 0)
  for (const path of paths) {
    const rule = path.rule
    const a = (path.amount =
      (dt * stats.speedMult * exposure * path.weight) / (Math.max(1, sum) * rule.duration))
    carbon += a
    for (const [k, v] of Object.entries(rule.gasInputs ?? {})) demand[k] = (demand[k] ?? 0) + a * v
    yieldSL += a * getFluidTotal(rule.gasOutputs ?? {})
    if (rule.heatPerBatch < 0) {
      floor = Math.max(floor, path.threshold)
      heatNeed -= a * rule.heatPerBatch
    }
  }
  let scale = Math.min(1, coal / carbon, (stats.gasOutBlock - getFluidTotal(b.gasOutBuf)) / yieldSL)
  for (const [k, v] of Object.entries(demand)) scale = Math.min(scale, (gas[k] ?? 0) / v)
  if (heatNeed > 0) scale = Math.min(scale, (capacity * (b.chamberTemp - floor + 0.5)) / heatNeed)
  if (scale <= 0) return
  let remaining = b.gasifyCoalRem ?? 0
  while (remaining < carbon * scale) {
    const index = b.solids.findIndex((s) => s.type === 'coal')
    if (index < 0) break
    b.solids.splice(index, 1)
    remaining++
  }
  b.gasifyCoalRem = Math.max(0, remaining - carbon * scale)
  for (const [k, v] of Object.entries(demand)) debit(b.gasOutBuf, k, debit(b.gasesIn, k, v * scale))
  let heat = 0,
    leading = 0
  kinetics.shares = {}
  for (const { rule, amount } of paths) {
    const reacted = amount * scale
    for (const [k, v] of Object.entries(rule.gasOutputs ?? {}))
      b.gasOutBuf[k] = (b.gasOutBuf[k] ?? 0) + v * reacted
    heat += reacted * rule.heatPerBatch
    kinetics.shares[rule.id] = amount / carbon
    if (rule.catalytic && stats.catalystMult > 1) kinetics.catalyzed = true
    if (rule.coalBed === 'lean' || rule.coalBed === 'rich') b.combustingNow = true
    else b.gasifyingNow = true
    if (amount > leading && !b.activeRuleId) {
      b.lastRuleId = rule.id
      leading = amount
    }
  }
  applyProcessHeat(b, heat, dt)
  b.gasOutTemp = b.chamberTemp
}
