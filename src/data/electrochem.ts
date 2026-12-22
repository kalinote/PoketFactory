import { rotate } from '@/core/directions'
import type { ItemId } from './items'
import type { Amounts } from '@/core/types/material'
import type { Building } from '@/core/types/building'
import { ELECTROCHEM_SYSTEMS } from './reactions'

export const electrodes: Partial<Record<ItemId, 'anode' | 'cathode' | 'either'>> = {
  iron_ingot: 'anode',
  lead_ingot: 'anode',
  copper_ingot: 'cathode',
  pbo2: 'cathode',
  coal: 'either',
  pbso4: 'either',
}
export const media = ['h2so4', 'water', 'ch3oh'] as const
export const fuelGases = ['h2', 'o2'] as const
export const cellLimits = { liquid: 20, gas: 1600, liquidProduct: 12, gasProduct: 1200, plates: 12 }
export function liquidOutlet(b: Building<'cell'>) {
  return b.splitProducts ? rotate(b.dir, 1) : b.dir
}
export const electrolysis = { water: 1, h2: 1358.7, o2: 1358.7 / 2 }
export const leadPair = {
  charged: ['lead_ingot', 'pbo2'],
  spent: ['pbso4', 'pbso4'],
  acid: 1.2,
  water: 0.8,
  dischargeSeconds: 18,
  chargeSeconds: 21,
  chargeKW: 120,
  dischargeHeat: 8.64,
  chargeHeat: 11.23,
} as const

// Flow rates at nominal load, in liquid L/s, gas SL/s and game kW.
export interface CellReaction {
  system: keyof typeof ELECTROCHEM_SYSTEMS
  pair?: { negative: ItemId; positive: ItemId; life: number }
  solvent?: { minimum: number; waterKW: number }
  inputs: Amounts
  outputs: Amounts
  heat: number
}
const iron = { inputs: { h2so4: 0.18 }, outputs: { h2: 180, feso4: 0.18 }, heat: 16.416 }
export const cellReactions: CellReaction[] = [
  {
    system: 'h2_o2_fuel_cell',
    solvent: { minimum: 0.3, waterKW: 105 },
    inputs: { h2: 260, o2: 130 },
    outputs: { water: 260 / electrolysis.h2 },
    heat: 10.368,
  },
  {
    system: 'dmfc_methanol',
    solvent: { minimum: 0.2, waterKW: 130 },
    inputs: { ch3oh: 0.22, o2: 180 },
    outputs: { co2: 120, water: 0.22 * 0.89 },
    heat: 12.96,
  },
  { ...iron, system: 'fe_cu_voltaic', pair: { negative: 'iron_ingot', positive: 'copper_ingot', life: 14 } },
  {
    ...iron,
    system: 'fe_c_voltaic',
    pair: { negative: 'iron_ingot', positive: 'coal', life: 18 },
    heat: 13.6,
  },
]
export const storageSystem = ELECTROCHEM_SYSTEMS.lead_acid_battery
