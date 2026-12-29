import { FURNACE_BURN_TIME, HYDRO_MAX_KW, REGULATOR_MAX_KW, TURBINE_MAX_KW } from './balance'
import { POWER_DEMAND, type BuildingId } from './buildings'

// Hardware limits. The process models never receive a building name.
export interface Motor {
  ratedKW: number
  efficiency: number
}
export const motors = {
  pump: { ratedKW: POWER_DEMAND.pump, efficiency: 0.85 },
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
  cell: { capacity: 240, cooling: 0.035 },
} satisfies Partial<Record<BuildingId, { capacity: number; cooling: number }>>

export const castingDie = {
  capacity: 260,
  cooling: 0.032,
  bufferL: 6,
  inletRate: 3,
  phaseConductance: 500,
  crucibleRate: 0.08,
  mouldRate: 0.42,
  crucibleCapacityPerL: 32,
  mouldCapacityPerL: 42,
}

export const pressureStages = {
  compressor: { nominalRatio: 5, deliveryBar: 12, maxGas: 520, maxLiquid: 40, maxTemp: 260 },
  regulator: { minDrop: 0.3, maxGas: 2000, maxLiquid: 45, minTemp: -40 },
  turbine: { minDrop: 0.4, minTemp: 110, maxGas: 1100, exhaustFraction: 0.3, minExhaust: 45 },
  // Under gravity, a charged line uses the low-head passage. Below
  // the rated flow it leaves this fraction of the head for line losses.
  hydro_turbine: { minDrop: 0.25, maxLiquid: 38, lowHeadFlowShare: 0.45 },
}

// Full structural socket. Flow in L/s, conductance in L/(s·bar)
// before applying occupied section and fluid mobility.
export const liquidSocket = { maxRate: 80, conductance: 600 }

export const fireboxes = {
  furnace: { airflow: 1, heatPerKJ: (28 * 3200 * FURNACE_BURN_TIME) / 760, ceilingC: 980, flueC: 450 },
}
