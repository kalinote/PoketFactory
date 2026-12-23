import type { RecipeId } from '@/data/recipes'
import type { BuildingId } from '@/data/buildings'
import type { FluidId } from '@/data/fluids'
import type { ItemId } from '@/data/items'
import type { SubstanceId } from '@/data/substances'

// Stable PF v1 wire indices. Never derive these from a reorderable game catalog.
export const BTYPE_LIST: readonly BuildingId[] = [
  'belt',
  'miner',
  'smelter',
  'assembler',
  'splitter',
  'solar',
  'placeholder', // Retired wire slot. New placeholders use named snapshots.
  'relay',
  'terminal',
  'merger',
  'storage',
  'pump',
  'pipe',
  'valve',
  'tank',
  'hp_pipe',
  'hp_tank',
  'compressor',
  'regulator',
  'gas_sep',
  'vent',
  'intake',
  'heat_exchanger',
  'turbine',
  'electrolyzer',
  'steam_trap',
  'chamber_ext',
  'hydro_turbine',
  'furnace',
  'bridge',
  'tank_ext',
  'insulated_pipe',
  'caster',
  'cell',
  'heat_pipe',
  'insulated_belt',
  'packer',
  'bottler',
  'membrane',
]

export const FLUID_LIST: readonly FluidId[] = [
  'water',
  'co',
  'co2',
  'steam',
  'o2',
  'h2',
  'so2',
  'molten_iron',
  'molten_copper',
  'molten_feo',
  'h2so4',
  'molten_lead',
  'ch3oh',
  'ch3oh_vapor',
  'liquid_so2',
  'liquid_co2',
  'lead_vapor',
  'iron_vapor',
  'copper_vapor',
  'feo_vapor',
  'h2so4_vapor',
  'carbonated_water',
  'n2',
  'feso4',
  'ar',
]

export const RECIPE_LIST: readonly RecipeId[] = ['circuit', 'gear', 'core']

export const ITEM_LIST: readonly ItemId[] = [
  'iron_ore',
  'copper_ore',
  'iron_ingot',
  'copper_ingot',
  'gear',
  'circuit',
  'core',
  'coal',
  'feo',
  'galena_ore',
  'lead_ingot',
  'pbo2',
  'pbso4',
  'package',
  'canister',
]

export const SUBSTANCE_LIST: readonly string[] = [
  'h2o',
  'fe',
  'cu',
  'pb',
  'feo',
  'fe2o3',
  'cufes2',
  'pbs',
  'c',
  'o2',
  'h2',
  'co',
  'co2',
  'so2',
  'ch3oh',
  'h2so4',
  'pbo2',
  'pbso4',
  'n2',
  'ar',
] satisfies SubstanceId[]

export const FORM_LIST: readonly string[] = ['chunk', 'ingot', 'gear', 'circuit', 'core']

export const PERK_LIST: readonly string[] = [
  'hp_casing',
  'turbine_impeller',
  'precision_mold',
  'hx_fins',
  'catalyst_bed',
  'trade_protocol',
  'electrochem_catalyst',
]

export const RULE_LIST: readonly string[] = [
  'water_vaporization',
  'iron_melting',
  'copper_melting',
  'feo_melting',
  'galena_smelting',
  'lead_dioxide_roasting',
  'lead_melting',
  'iron_smelting',
  'iron_h2_reduction',
  'copper_smelting',
  'feo_co_reduction',
  'feo_h2_reduction',
  'water_gas_reaction',
  'boudouard_reaction',
  'coal_partial_combustion',
  'coal_complete_combustion',
  'h2_combustion',
  'co2_h2_reduction',
  'sulfuric_acid_synthesis',
  'methanol_synthesis',
  'methanol_reforming',
  'water_gas_shift',
]

export const MERGER_LIST: readonly string[] = [
  'alternate',
  'sync',
  'prio_left',
  'prio_center',
  'prio_right',
  'random',
]

export const ROLE_TANK_LIST: readonly string[] = ['cap', 'insulate', 'stir']

export const ROLE_CHAMBER_LIST: readonly string[] = ['port', 'catalyst', 'insulate']

export const MOLD_LIST: readonly string[] = ['gear']

// Each recipe stores only counts, in this exact input order.
export const RECIPE_INPUTS: Readonly<Record<string, readonly string[]>> = {
  circuit: ['iron_ingot', 'copper_ingot'],
  gear: ['iron_ingot'],
  core: ['circuit', 'gear'],
}
