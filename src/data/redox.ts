import type { Amounts } from '@/core/types/material'
import { PHASE_PAIRS } from './fluids'
import type { ItemId } from './items'

// Every potential is expressed as a reduction potential on the same scale.
// Signed inventory changes are for reduction. Reversing the sign gives
// oxidation. H+ and e− are exchanged internally, never stored as free gas.
// L and SL coefficients retain the game's calibrated yields.
export interface HalfReaction {
  id: string
  label: string
  electrons: number
  potentialV: number
  channel: 'proton' | 'sulfate'
  reduction: Amounts
  // Allowed contacts on the negative and positive sides during discharge.
  donor?: {
    plate?: ItemId
    lossV: number
    resistanceV: number
    minMedium: number
    electronRate: number
    currentKA: number
    wearPerSecond?: number
  }
  acceptor?: { plate?: ItemId; hydrogenSurface?: boolean }
  spent?: ItemId
  reversible?: boolean
}

const vapor = PHASE_PAIRS.find((p) => p.liquid === 'water')
if (!vapor) throw new Error('缺少水的计量关系')
const gasPerL = vapor.slPerL
export const halfReactions: readonly HalfReaction[] = [
  // 2H+ + 2e− → H₂
  {
    id: 'h2',
    label: '氢',
    electrons: 2,
    channel: 'proton',
    potentialV: 0,
    reduction: { h2: 1 },
    reversible: true,
    donor: { lossV: 0.23, resistanceV: 0.34375, minMedium: 0.3, electronRate: 520, currentKA: 160 },
    acceptor: { hydrogenSurface: true },
  },
  // O₂ + 4H+ + 4e− → 2H₂O
  {
    id: 'o2',
    label: '氧',
    electrons: 4,
    channel: 'proton',
    potentialV: 1.23,
    reduction: { o2: -1, water: 2 / gasPerL },
    reversible: true,
    acceptor: {},
  },
  // CO₂ + 6H+ + 6e− → CH₃OH + H₂O
  {
    id: 'methanol',
    label: '甲醇',
    electrons: 6,
    channel: 'proton',
    potentialV: 0.02,
    reduction: { co2: -1, ch3oh: 0.22 / 120, water: 3 / gasPerL - 0.1958 / 120 },
    donor: { lossV: 0.21, resistanceV: 0.2973, minMedium: 0.2, electronRate: 720, currentKA: 185 },
  },
  // FeSO₄ + 2H+ + 2e− → Fe + H₂SO₄. The plate is consumed on oxidation.
  {
    id: 'fe',
    label: '铁',
    electrons: 2,
    channel: 'proton',
    potentialV: -0.44,
    reduction: { h2so4: 0.001, feso4: -0.001 },
    donor: {
      plate: 'iron_ingot',
      lossV: 0.02,
      resistanceV: 0,
      minMedium: 1e-9,
      electronRate: 360,
      currentKA: 250,
      wearPerSecond: 1 / 14,
    },
  },
  // PbSO₄ + 2H+ + 2e− → Pb + H₂SO₄
  {
    id: 'pb',
    label: '铅',
    electrons: 2,
    channel: 'sulfate',
    potentialV: -0.36,
    reduction: { h2so4: 0.6 },
    spent: 'pbso4',
    reversible: true,
    donor: {
      plate: 'lead_ingot',
      lossV: 0.05,
      resistanceV: 0,
      minMedium: 0,
      electronRate: 2 / 18,
      currentKA: 70,
    },
  },
  // PbO₂ + H₂SO₄ + 2H+ + 2e− → PbSO₄ + 2H₂O
  {
    id: 'pbo2',
    label: '二氧化铅',
    electrons: 2,
    channel: 'sulfate',
    potentialV: 1.69,
    reduction: { h2so4: -0.6, water: 0.8 },
    spent: 'pbso4',
    reversible: true,
    acceptor: { plate: 'pbo2' },
  },
]
