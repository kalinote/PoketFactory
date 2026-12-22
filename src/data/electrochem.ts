import { rotate } from '@/core/directions'
import type { Amounts } from '@/core/types/material'
import type { Building } from '@/core/types/building'
import { ITEMS, type ItemId } from './items'
import { FLUIDS } from './fluids'
import { SUBSTANCES, resolveSubstanceId } from './substances'
import { halfReactions, type HalfReaction } from './redox'

export function electrodeProperties(key: string) {
  const id = resolveSubstanceId(key)
  return id ? SUBSTANCES[id].electrode : undefined
}
export const electrodes: Partial<Record<ItemId, 'anode' | 'cathode' | 'either'>> = {}
for (const key of Object.keys(ITEMS)) {
  const profile = electrodeProperties(key)
  if (profile) electrodes[key as ItemId] = profile.slot
}

export const cellLimits = { liquid: 20, gas: 1600, liquidProduct: 12, gasProduct: 1200, plates: 12 }
export const chargeStage = { volts: 2.4, maxKA: 50, seconds: 21, headroom: 0.3 }
export const splitStage = { volts: 1.8, headroom: 0.3, capacity: 3 }
export function liquidOutlet(b: Building<'cell'>) {
  return b.splitProducts ? rotate(b.dir, 1) : b.dir
}

export interface Couple {
  negative: HalfReaction
  positive: HalfReaction
  donor: NonNullable<HalfReaction['donor']>
  acceptor: NonNullable<HalfReaction['acceptor']>
  electrons: number
  openV: number
  change: Amounts
  reversible: boolean
}
function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a
}

export function coupleHalves(negative: HalfReaction, positive: HalfReaction): Couple | null {
  const donor = negative.donor,
    acceptor = positive.acceptor
  if (!donor || !acceptor || negative.channel !== positive.channel || negative.id === positive.id) return null
  const openV = positive.potentialV - negative.potentialV
  if (!(openV > 0)) return null
  for (const half of [negative, positive]) {
    if (!Number.isSafeInteger(half.electrons) || half.electrons < 1)
      throw new Error('半反应电子数无效 ' + half.id)
  }
  const electrons = (negative.electrons / gcd(negative.electrons, positive.electrons)) * positive.electrons
  const change: Amounts = {}
  for (const [half, sign] of [
    [negative, -1],
    [positive, 1],
  ] as const) {
    const factor = (sign * electrons) / half.electrons
    for (const [key, value] of Object.entries(half.reduction)) {
      const n = (change[key] ?? 0) + value * factor
      if (Math.abs(n) < 1e-12) delete change[key]
      else change[key] = n
    }
  }
  return {
    negative,
    positive,
    donor,
    acceptor,
    openV,
    change,
    electrons,
    reversible: !!(negative.reversible && positive.reversible),
  }
}

export function compileCouples(rules: readonly HalfReaction[]) {
  const pairs: Couple[] = []
  const ids = new Set<string>()
  for (const rule of rules) {
    if (ids.has(rule.id) || !Number.isFinite(rule.potentialV)) throw new Error('半反应定义冲突 ' + rule.id)
    ids.add(rule.id)
    for (const [k, v] of Object.entries(rule.reduction))
      if (!FLUIDS[k] || !Number.isFinite(v)) throw new Error('半反应组分无效 ' + k)
    for (const other of rules) {
      const pair = coupleHalves(rule, other)
      if (pair) pairs.push(pair)
    }
  }
  return pairs.sort(
    (a, b) =>
      b.openV - a.openV ||
      a.negative.id.localeCompare(b.negative.id) ||
      a.positive.id.localeCompare(b.positive.id),
  )
}
export const couples = compileCouples(halfReactions)
const inputs = new Set(
  couples.flatMap((c) => Object.keys(c.change).filter((k) => (c.change[k] ?? 0) < 0 || c.reversible)),
)
export const media = Object.keys(FLUIDS).filter(
  (k) => FLUIDS[k]?.kind === 'liquid' && (FLUIDS[k]?.electrolyte || inputs.has(k)),
)
export const fuelGases = Object.keys(FLUIDS).filter((k) => FLUIDS[k]?.kind === 'gas' && inputs.has(k))

// A two-outlet porous electrolyzer can reverse a couple converting two
// gases into a single liquid. No independent splitting recipe is needed.
export function splitProducts(pair: Couple) {
  if (!pair.reversible || pair.donor.plate || pair.acceptor.plate) return null
  const entries = Object.entries(pair.change)
  const feed = entries.filter(([k, v]) => v > 0 && FLUIDS[k]?.kind === 'liquid')
  const gases = entries.filter(([k, v]) => v < 0 && FLUIDS[k]?.kind === 'gas')
  const liquid = feed[0]
  if (!liquid || gases.length !== 2 || entries.length !== 3) return null
  const product = (half: HalfReaction) => {
    const item = gases.find(([key]) => half.reduction[key])
    return item ? { key: item[0], amount: -item[1] / liquid[1] } : null
  }
  const cathode = product(pair.negative),
    anode = product(pair.positive)
  if (!cathode || !anode || anode.key === cathode.key) return null
  return { feed: liquid[0], cathode, anode, pair }
}
export const splitPaths = couples.flatMap((c) => splitProducts(c) ?? [])

export function storagePlates(pair: Couple) {
  const { negative, positive, donor, acceptor } = pair
  if (!pair.reversible || !donor.plate || !acceptor.plate || !negative.spent || !positive.spent) return null
  return {
    charged: [donor.plate, acceptor.plate] as const,
    spent: [negative.spent, positive.spent] as const,
    pair,
  }
}
export const storagePaths = couples.flatMap((c) => storagePlates(c) ?? [])
export type StoragePath = (typeof storagePaths)[number]
