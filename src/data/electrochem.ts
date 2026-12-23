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
  const side = b.cellMode === 'electrolysis' ? b.divided !== false : b.splitProducts
  return side ? rotate(b.dir, 1) : b.dir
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
    if (!Number.isSafeInteger(rule.electrons) || rule.electrons < 1)
      throw new Error('半反应电子数无效 ' + rule.id)
    const d = rule.donor
    if (
      d &&
      (![d.lossV, d.resistanceV, d.minMedium, d.wearPerSecond ?? 0].every(
        (n) => Number.isFinite(n) && n >= 0,
      ) ||
        ![d.electronRate, d.currentKA].every((n) => Number.isFinite(n) && n > 0))
    )
      throw new Error('半反应速率或损耗无效 ' + rule.id)
    for (const [key, role] of [
      [d?.plate, 'anode'],
      [rule.acceptor?.plate, 'cathode'],
    ] as const) {
      if (!key) continue
      const slot = electrodes[key]
      if (slot !== role && slot !== 'either') throw new Error('半反应电极不匹配 ' + rule.id + ' ' + key)
    }
    if (rule.spent && !ITEMS[rule.spent]) throw new Error('半反应产物无效 ' + rule.id)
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
export const splitPaths = couples.flatMap((c) => {
  const path = splitProducts(c)
  if (!path) return []
  const { feed, cathode, anode, pair } = path
  const liquid = FLUIDS[feed]!
  const negative = FLUIDS[cathode.key]!.formula,
    positive = FLUIDS[anode.key]!.formula
  const minV = pair.openV + pair.donor.lossV
  const legacy = feed === 'water' && cathode.key === 'h2' && anode.key === 'o2'
  // Old guide links and reaction names survive the migration. These labels
  // are never used to select a pathway or decide amounts.
  const code = pair.negative.id + '_' + pair.positive.id
  return [
    {
      ...path,
      minV,
      negative,
      positive,
      feedName: liquid.name,
      guideId: legacy ? 'rxn_electrolysis' : 'rxn_electrolysis_' + code,
      reaction: {
        id: legacy ? 'water_electrolysis' : 'electrolysis_' + code,
        machine: 'cell',
        isPhysical: false,
        name: liquid.name + '电解',
        equation: legacy ? '2H₂O(l) === 2H₂↑ + O₂↑' : `${liquid.formula}(l) → ${negative}↑ + ${positive}↑`,
        condition: `外加电压 > ${+minV.toFixed(3)} V · 两路分别排气`,
      },
    },
  ]
})
export function splitPathFor(b: Building<'electrolyzer'>) {
  return splitPaths.find((p) => p.feed === (b.feedId ?? 'water'))
}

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
