import { HYDRO_MAX_KW, REGULATOR_MAX_KW, TURBINE_MAX_KW } from './balance'
import { POWER_DEMAND, type BuildingId } from './buildings'

// Hardware limits. The process models never receive a building name.
export interface Motor {
  ratedKW: number
  efficiency: number
}
export const motors = {
  compressor: { ratedKW: POWER_DEMAND.compressor, efficiency: 0.85 },
  electrolyzer: { ratedKW: POWER_DEMAND.electrolyzer, efficiency: 0.8 },
} satisfies Partial<Record<BuildingId, Motor>>

export interface Generator {
  efficiency: number
  ratedKW: number
  spinRate: number
}
export const generators = {
  regulator: { efficiency: 0.85, ratedKW: REGULATOR_MAX_KW, spinRate: 0 },
  turbine: { efficiency: 0.85, ratedKW: TURBINE_MAX_KW, spinRate: 5.5 },
  hydro_turbine: { efficiency: 0.9, ratedKW: HYDRO_MAX_KW, spinRate: 5.5 },
} satisfies Partial<Record<BuildingId, Generator>>

export const thermalCasings = {
  coal_gen: { capacity: 300, cooling: 0.025 },
  cell: { capacity: 240, cooling: 0.035 },
} satisfies Partial<Record<BuildingId, { capacity: number; cooling: number }>>

export const pressureStages = {
  compressor: { maxRatio: 5, deliveryBar: 12, maxGas: 520, maxLiquid: 40, maxTemp: 260 },
  regulator: { minDrop: 0.3, maxGas: 2000, maxLiquid: 45, minTemp: -40 },
  turbine: { minDrop: 0.4, minTemp: 110, maxGas: 1100, exhaustFraction: 0.3, minExhaust: 45 },
  hydro_turbine: { minDrop: 0.25, maxLiquid: 38 },
}
