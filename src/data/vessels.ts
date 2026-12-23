import type { BuildingId } from './buildings'
import {
  CHAMBER_BASE_VOL_L,
  CHAMBER_EXT_VOL_L,
  HIGH_MAX_BAR,
  LOW_MAX_BAR,
  PIPE_CAP_L,
  SMELTER_MAX_TEMP_C,
  TANK_CAP_L,
  TANK_SOLID_CAP,
} from './balance'

export type PressureTier = 'low' | 'high'
export interface VesselSpec {
  geometry: 'line' | 'reservoir'
  tier: PressureTier
  capacityL: number
  maxBar: number
  minHeadspaceL: number
  phaseRate: number
  solidCapacity: number
  outputSlots: number
  contactArea: number
  wallCapacity: number
  flowResistance: number
  cooling: number
  coupling: number
}
const line: VesselSpec = {
  geometry: 'line',
  tier: 'low',
  capacityL: PIPE_CAP_L,
  maxBar: LOW_MAX_BAR,
  minHeadspaceL: 1,
  phaseRate: 15,
  solidCapacity: 0,
  outputSlots: 0,
  contactArea: 1,
  wallCapacity: 40,
  flowResistance: 1,
  cooling: 0.045,
  coupling: 0.18,
}
const reservoir: VesselSpec = {
  geometry: 'reservoir',
  tier: 'low',
  capacityL: TANK_CAP_L,
  maxBar: LOW_MAX_BAR,
  minHeadspaceL: 80,
  phaseRate: 0.42,
  solidCapacity: TANK_SOLID_CAP,
  outputSlots: 6,
  contactArea: 1,
  wallCapacity: 300,
  flowResistance: 1,
  cooling: 0.015,
  coupling: 0.25,
}
const high = { tier: 'high', maxBar: HIGH_MAX_BAR } as const
export const vessels = {
  pipe: line,
  insulated_pipe: { ...line, cooling: 0.0025, coupling: 0.02 },
  hp_pipe: { ...line, ...high },
  valve: line,
  tank: reservoir,
  hp_tank: { ...reservoir, ...high },
} satisfies Partial<Record<BuildingId, VesselSpec>>
export function vesselSpec(type: string): VesselSpec | undefined {
  return Object.hasOwn(vessels, type) ? vessels[type as keyof typeof vessels] : undefined
}

// A heated chamber has separate inlet reservoirs, a solid bed and an
// exhaust manifold. The burner and heater are interchangeable heat sources.
const chamber = {
  capacityL: CHAMBER_BASE_VOL_L,
  extensionL: CHAMBER_EXT_VOL_L,
  wallCapacity: 320,
  extraWall: 110,
  maxBar: 10,
  maxTemp: SMELTER_MAX_TEMP_C,
  solidCapacity: 4,
  extraSolids: 2,
  gasInSL: 2400,
  extraGasSL: 1200,
  gasRate: 900,
  exchangeRate: 150, // L/s, headspace circulation before exhaust
  liquidInL: 2.5,
  extraLiquidL: 1.5,
  liquidOutL: 10,
  extraOutL: 5,
  liquidRate: 2,
  pressureFeedRate: 3.5,
  phaseRate: 0.42,
  surface: true,
  gasInTier: 'low',
  gasOutFraction: 0.85,
} as const
export const chambers = {
  smelter: { ...chamber, heatSource: 'electric' },
  furnace: { ...chamber, heatSource: 'combustion' },
} as const satisfies Partial<Record<BuildingId, typeof chamber & { heatSource: 'electric' | 'combustion' }>>

interface Manifold {
  inlet: 'rear' | 'sides' | 'unassigned'
  tier: PressureTier | 'both'
  liquidL: number
  gasSL: number
}
export const intakes = {
  turbine: { inlet: 'rear', tier: 'both', gasSL: 1400, liquidL: 0 },
  hydro_turbine: { inlet: 'rear', tier: 'both', gasSL: 0, liquidL: 100 },
  compressor: { inlet: 'rear', tier: 'low', gasSL: 1400, liquidL: 100 },
  regulator: { inlet: 'rear', tier: 'high', gasSL: 8100, liquidL: 100 },
  membrane: { inlet: 'rear', tier: 'both', gasSL: 1400, liquidL: 0 },
  gas_sep: { inlet: 'unassigned', tier: 'both', gasSL: 1400, liquidL: 0 },
  steam_trap: { inlet: 'sides', tier: 'low', gasSL: 0, liquidL: 100 },
} satisfies Partial<Record<BuildingId, Manifold>>

// An impermeable wall deliberately exposes only a thermal contact.
export interface Wall {
  conductance: number
}
// Effective inventory in the finned channel. Calibrated against 35 heat
// units per L of water and 0.28 per SL of air in the original hardware.
// Each other fluid keeps its actual volumetric heat capacity ratio.
export const exchangerWall = {
  conductance: 165,
  capacity: 180,
  contact: { liquid: 35 / 4184, gas: 0.28 / 1.2 },
}
