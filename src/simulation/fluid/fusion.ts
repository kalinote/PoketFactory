import type { Amounts } from '@/core/types/material'
import { P_ATM_BAR } from '@/data/balance'
import { fusionRules } from '@/data/phase'
import { SUBSTANCES } from '@/data/substances'
import { mixtureCapacity } from '../thermal/physics'
import { getFluidPhasePoints } from './properties'

type FusionRule = NonNullable<ReturnType<typeof fusionRules.get>>
interface Batch {
  sign: 1 | -1
  melt: number
  parts: { rule: FusionRule; stock: number }[]
}

// One source of heat (liquid layer, solid bed, or vessel). The phase
// farthest from its melting point is processed first. At the same
// transition temperature there is no preferred species, so a common
// fraction of every component changes phase, regardless of its name.
export function fusionBatches(
  stock: Amounts,
  temp: number,
  absolute: () => number,
  sign: 1 | -1,
  deadBand: number,
) {
  const groups = new Map<number, Batch>()
  for (const key in stock) {
    const rule = fusionRules.get(key)
    if (!rule || !(stock[key]! > 0)) continue
    const substance = SUBSTANCES[rule.id]!
    if (!substance.meltSlope && sign * (rule.meltC - temp) <= deadBand) continue
    const bar = absolute()
    if (bar < (substance.triplePBar ?? 0)) continue
    const melt = getFluidPhasePoints(rule.id, bar - P_ATM_BAR).meltC
    if (sign * (melt - temp) <= deadBand) continue
    let batch = groups.get(melt)
    if (!batch) groups.set(melt, (batch = { sign, melt, parts: [] }))
    batch.parts.push({ rule, stock: stock[key]! })
  }
  return [...groups.values()].sort((a, b) => sign * (b.melt - a.melt))
}

// Legacy vessels use a fixed equivalent volume and thermal capacity for
// both phases. A free deposit has its own heat capacity and displacement.
export function planFusion(batch: Batch, temp: number, capacity: number, rate: number, room?: () => number) {
  const { sign, melt, parts } = batch
  const deficit = capacity * sign * (melt - temp)
  if (!(deficit > 0)) return
  let latent = 0,
    change = 0,
    expansion = 0,
    total = 0
  for (const { rule, stock } of parts) {
    const diff = room ? rule.solidCp - mixtureCapacity({ [rule.liquid]: 1 }) : 0
    const heat = rule.fusion - diff * (melt - rule.meltC)
    if (!(heat > 0)) return
    latent += stock * heat
    change += sign * stock * diff
    expansion += sign * stock * (rule.solidRatio - 1)
    total += stock
  }
  const fraction = Math.min(
    1,
    rate / total,
    deficit / latent,
    room && expansion > 0 ? room() / expansion : Infinity,
  )
  if (!(fraction * total > 1e-12)) return
  const next = melt - (sign * (deficit - latent * fraction)) / (capacity + change * fraction)
  if (!(next >= -273 && next <= 10000)) return
  return { temp: next, expansion: expansion * fraction, fraction }
}
