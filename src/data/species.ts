import type { Solution } from './solutions'
import { FURNACE_BURN_TIME } from './balance'
import type { Amounts } from '@/core/types/material'

export interface Fuel {
  burnTime: number // seconds per solid item at unit airflow
  releaseKJ: number // calibrated heat released per item
  flueSL: Amounts
  oxidant?: { key: string; amount: number; rich: string; lean: string }
  reaction: string
}

// K, absolute bar, g/mol, g/cm³, J/(mol·K) and J/mol. The stock keys
// describe forms the game can transport. A known boiling point alone does
// not imply that a condensed inventory or a latent heat is available.
export interface TransportForm {
  shortName?: string
  key: string
  name?: string
  formula?: string
  color?: string
  darkColor?: string
  defaultTemp: number
}
export interface SubstanceDefinition {
  solidName?: string
  /** Enables the molten metal appearance in the chamber viewer. */
  metal?: true
  liquid?: TransportForm
  gas?: TransportForm
  /** Explicitly transport two phases without claiming a vapour model. */
  vaporExchange?: false
  /** Optional dissolved transport form. Automatically registered with the pure phases. */
  dissolved?: Solution & { key: string }
  permeance?: Partial<Record<import('./membranes').Film, number>>
  gasDensity?: number
  /** Dynamic viscosity (mPa·s) and thermal conductivity (W/m/K) at the reference state. */
  viscosity?: number
  liquidConductivity?: number
  gasConductivity?: number
  slPerL?: number
  jouleThomson?: number
  critical?: { tempC: number; bar: number }
  tripleCurve?: { below: number; above: number }
  miscible?: string
  flashGroup?: string
  aqueous?: boolean
  // Effective electrical contact and transport properties at room temperature.
  electrolyte?: { acid: boolean; resistance: number }
  electrode?: { slot: 'anode' | 'cathode' | 'either'; hydrogen?: { lossV: number; wear: number } }
  legacyBoilRule?: string
  fuel?: Fuel
  name: string
  formula: string
  molarMass: number
  density: { solid: number; liquid: number }
  cp: { solid: number; liquid: number; gas: number }
  meltK: number
  boilK: number
  meltSlope?: number
  dHfus: number
  dHvap: number
  gamma: number
  solidProps: { strength: number; conductivity: number }
  color: { solid: string; liquid: string; gas: string }
  stroke: string
  baseValue: number
  decompK?: number
  sublimes?: boolean
  sublimeK?: number
  triplePBar?: number
}
// Missing phases have no required property blocks. Older chemistry and
// item views have a dense numeric shape. Fill only their unused slots here,
// never infer a transport key or a thermodynamic transition.
type CondensedRecord = Omit<SubstanceDefinition, 'cp' | 'color' | 'gas' | 'gamma' | 'boilK' | 'dHvap'> & {
  liquid: TransportForm
  gas?: never
  cp: { liquid: number; solid: number }
  color: { liquid: string; solid: string }
}
type GasRecord = Pick<
  SubstanceDefinition,
  | 'name'
  | 'formula'
  | 'molarMass'
  | 'gamma'
  | 'gasDensity'
  | 'permeance'
  | 'jouleThomson'
  | 'stroke'
  | 'dissolved'
> & {
  gas: TransportForm
  gasConductivity: number
  cp: { gas: number }
  color: { gas: string }
}
// A nonvolatile solute can be introduced without inventing a melt or a vapour.
// In this model its only mobile form is the dissolved stock.
type SoluteRecord = Pick<
  SubstanceDefinition,
  'name' | 'formula' | 'molarMass' | 'solidName' | 'solidProps' | 'stroke'
> & {
  dissolved: Solution & { key: string; precipitation: NonNullable<Solution['precipitation']> }
  density: { solid: number }
  cp: { solid: number }
  color: { solid: string }
}
type RecordInput = SubstanceDefinition | CondensedRecord | GasRecord | SoluteRecord
function complete(s: RecordInput): SubstanceDefinition {
  if ('boilK' in s) return s
  if ('liquid' in s) {
    return {
      ...s,
      boilK: 0,
      dHvap: 0,
      gamma: 1,
      color: { ...s.color, gas: s.color.liquid },
      cp: { ...s.cp, gas: 0 },
    }
  }
  if (!('gas' in s)) {
    return {
      ...s,
      density: { ...s.density, liquid: 0 },
      cp: { ...s.cp, gas: 0, liquid: 0 },
      color: { ...s.color, gas: s.color.solid, liquid: s.color.solid },
      meltK: 0,
      boilK: 0,
      dHfus: 0,
      dHvap: 0,
      gamma: 1,
      baseValue: 0,
    }
  }
  return {
    ...s,
    density: { liquid: 0, solid: 0 },
    solidProps: { conductivity: 0, strength: 0 },
    meltK: 0,
    dHfus: 0,
    boilK: 0,
    dHvap: 0,
    baseValue: 0,
    cp: { solid: 0, liquid: 0, ...s.cp },
    color: { solid: s.color.gas, liquid: s.color.gas, ...s.color },
  }
}

const substancesDefinitions = {
  ar: {
    gasConductivity: 0.018,
    permeance: { polymer: 1.5, sieve: 0.9 },
    name: '氩',
    formula: 'Ar',
    molarMass: 39.948,
    density: { solid: 1.616, liquid: 1.395 },
    cp: { solid: 25, liquid: 44, gas: 20.786 },
    meltK: 83.81,
    boilK: 87.3,
    dHfus: 1188,
    dHvap: 6430,
    gamma: 5 / 3,
    solidProps: { strength: 3, conductivity: 0.002 },
    color: { solid: '#e5def8', liquid: '#c4b5fd', gas: '#b8a7ea' },
    stroke: '#7763b6',
    baseValue: 1,
    gas: { key: 'ar', name: '氩气', defaultTemp: 25 },
    jouleThomson: 0.37,
    critical: { tempC: -122.46, bar: 48.63 },
  },
  n2: {
    gasConductivity: 0.026,
    permeance: { polymer: 1, sieve: 0.65 },
    name: '氮',
    formula: 'N₂',
    molarMass: 28.014,
    density: { solid: 1.026, liquid: 0.808 },
    cp: { solid: 29, liquid: 57, gas: 1.04 * 28.014 },
    meltK: 63.15,
    boilK: 77.35,
    dHfus: 720,
    dHvap: 5570,
    gamma: 1.4,
    solidProps: { strength: 3, conductivity: 0.002 },
    color: { solid: '#dceaf3', liquid: '#afcde8', gas: '#a8b6ce' },
    stroke: '#667790',
    baseValue: 1,
    gas: { key: 'n2', name: '氮气', defaultTemp: 25 },
    gasDensity: 0.001145,
    jouleThomson: 0.25,
    critical: { tempC: -146.95, bar: 33.96 },
  },
  h2o: {
    gasConductivity: 0.025,
    viscosity: 1,
    liquidConductivity: 0.6,
    permeance: { polymer: 6, sieve: 3 },
    electrolyte: { acid: false, resistance: 1 },
    solidName: '冰',
    liquid: { key: 'water', name: '水', formula: 'H₂O', defaultTemp: 20, darkColor: '#0284c7' },
    gas: {
      key: 'steam',
      name: '水蒸气',
      shortName: '蒸汽',
      formula: 'H₂O(g)',
      defaultTemp: 280,
      color: '#e0f2fe',
      darkColor: '#7dd3fc',
    },
    gasDensity: 0.000736,
    slPerL: 1358.7,
    jouleThomson: 0.5,
    miscible: 'polar',
    flashGroup: 'polar',
    aqueous: true,
    legacyBoilRule: 'water_vaporization',
    name: '水',
    formula: 'H₂O',
    molarMass: 18.015,
    density: { solid: 0.917, liquid: 1.0 },
    cp: { solid: 37.6, liquid: 4.184 * 18.015, gas: 2.01 * 18.015 },
    meltK: 273.15,
    boilK: 373.15,
    meltSlope: -0.0074,
    dHfus: 6010,
    dHvap: 40650,
    gamma: 1.33,
    solidProps: { strength: 14, conductivity: 0.01 },
    color: { solid: '#7dd3fc', liquid: '#38bdf8', gas: '#e2e8f0' },
    stroke: '#0369a1',
    baseValue: 10,
  },
  fe: {
    metal: true,
    gasConductivity: 0.025,
    viscosity: 6,
    liquidConductivity: 30,
    electrode: { slot: 'anode' },
    liquid: { key: 'molten_iron', defaultTemp: 1580, darkColor: '#e11d48' },
    gas: { key: 'iron_vapor', defaultTemp: 2882 },
    name: '铁',
    formula: 'Fe',
    molarMass: 55.845,
    density: { solid: 7.87, liquid: 6.98 },
    cp: { solid: 0.45 * 55.845, liquid: 0.82 * 55.845, gas: 25.7 },
    meltK: 1811.15,
    boilK: 3135.15,
    meltSlope: 0.003,
    dHfus: 13810,
    dHvap: 349600,
    gamma: 1.66,
    solidProps: { strength: 78, conductivity: 0.55 },
    color: { solid: '#cbd5e1', liquid: '#fb7185', gas: '#fda4af' },
    stroke: '#334155',
    baseValue: 18,
  },
  cu: {
    metal: true,
    gasConductivity: 0.026,
    viscosity: 4.3,
    liquidConductivity: 160,
    electrode: { slot: 'cathode', hydrogen: { lossV: 0.04, wear: 1 } },
    liquid: { key: 'molten_copper', defaultTemp: 1120, darkColor: '#c2410c' },
    gas: { key: 'copper_vapor', defaultTemp: 2582 },
    name: '铜',
    formula: 'Cu',
    molarMass: 63.546,
    density: { solid: 8.96, liquid: 8.02 },
    cp: { solid: 0.385 * 63.546, liquid: 0.49 * 63.546, gas: 20.8 },
    meltK: 1358.15,
    boilK: 2835.15,
    meltSlope: 0.004,
    dHfus: 13260,
    dHvap: 300400,
    gamma: 1.66,
    solidProps: { strength: 62, conductivity: 0.95 },
    color: { solid: '#fb923c', liquid: '#f97316', gas: '#fdba74' },
    stroke: '#78350f',
    baseValue: 22,
  },
  pb: {
    metal: true,
    gasConductivity: 0.018,
    viscosity: 2.4,
    liquidConductivity: 16,
    electrode: { slot: 'anode' },
    liquid: { key: 'molten_lead', defaultTemp: 380, darkColor: '#3730a3' },
    gas: { key: 'lead_vapor', defaultTemp: 1769 },
    name: '铅',
    formula: 'Pb',
    molarMass: 207.2,
    density: { solid: 11.34, liquid: 10.66 },
    cp: { solid: 0.129 * 207.2, liquid: 0.147 * 207.2, gas: 20.8 },
    meltK: 600.65,
    boilK: 2022.15,
    meltSlope: 0.008,
    dHfus: 4770,
    dHvap: 179500,
    gamma: 1.66,
    solidProps: { strength: 36, conductivity: 0.35 },
    color: { solid: '#818cf8', liquid: '#6366f1', gas: '#a5b4fc' },
    stroke: '#1e1b4b',
    baseValue: 20,
  },
  feo: {
    gasConductivity: 0.024,
    viscosity: 24,
    liquidConductivity: 3,
    liquid: { key: 'molten_feo', defaultTemp: 1420, darkColor: '#78716c' },
    gas: { key: 'feo_vapor', defaultTemp: 3434 },
    name: '氧化亚铁',
    formula: 'FeO',
    molarMass: 71.844,
    density: { solid: 5.74, liquid: 4.9 },
    cp: { solid: 0.67 * 71.844, liquid: 0.9 * 71.844, gas: 44.0 },
    meltK: 1650.15,
    boilK: 3687.15,
    meltSlope: 0.004,
    dHfus: 24060,
    dHvap: 310000,
    gamma: 1.3,
    solidProps: { strength: 52, conductivity: 0.08 },
    color: { solid: '#94a3b8', liquid: '#a8a29e', gas: '#cbd5e1' },
    stroke: '#1e293b',
    baseValue: 12,
  },
  fe2o3: {
    name: '铁矿石',
    formula: 'Fe₂O₃',
    molarMass: 159.69,
    density: { solid: 5.2, liquid: 4.6 },
    cp: { solid: 0.65 * 159.69, liquid: 120.0, gas: 90.0 },
    meltK: 1838.15,
    boilK: 3400.15,
    decompK: 1730.15,
    meltSlope: 0.003,
    dHfus: 42000,
    dHvap: 360000,
    gamma: 1.25,
    solidProps: { strength: 45, conductivity: 0.04 },
    color: { solid: '#60a5fa', liquid: '#93c5fd', gas: '#bfdbfe' },
    stroke: '#1e3a8a',
    baseValue: 8,
  },
  cufes2: {
    name: '铜矿石',
    formula: 'CuFeS₂',
    molarMass: 183.52,
    density: { solid: 4.2, liquid: 3.9 },
    cp: { solid: 0.54 * 183.52, liquid: 112.0, gas: 88.0 },
    meltK: 1223.15,
    boilK: 2600.15,
    decompK: 1173.15,
    meltSlope: 0.004,
    dHfus: 35000,
    dHvap: 310000,
    gamma: 1.25,
    solidProps: { strength: 40, conductivity: 0.06 },
    color: { solid: '#fb923c', liquid: '#f97316', gas: '#fed7aa' },
    stroke: '#7c2d12',
    baseValue: 10,
  },
  pbs: {
    name: '方铅矿',
    formula: 'PbS',
    molarMass: 239.27,
    density: { solid: 7.5, liquid: 6.8 },
    cp: { solid: 0.21 * 239.27, liquid: 60.0, gas: 44.0 },
    meltK: 1387.15,
    boilK: 2400.15,
    decompK: 973.15,
    meltSlope: 0.006,
    dHfus: 36400,
    dHvap: 240000,
    gamma: 1.28,
    solidProps: { strength: 38, conductivity: 0.12 },
    color: { solid: '#a78bfa', liquid: '#8b5cf6', gas: '#ddd6fe' },
    stroke: '#3b0764',
    baseValue: 12,
  },
  c: {
    fuel: {
      burnTime: FURNACE_BURN_TIME,
      releaseKJ: 760,
      flueSL: { co2: 1020 },
      oxidant: { key: 'o2', amount: 1020, rich: 'coal_complete_combustion', lean: 'coal_partial_combustion' },
      reaction: 'coal_combustion',
    },
    electrode: { slot: 'either', hydrogen: { lossV: 0.14, wear: 14 / 18 } },
    name: '碳',
    formula: 'C',
    molarMass: 12.011,
    density: { solid: 1.4, liquid: 1.35 },
    cp: { solid: 0.71 * 12.011, liquid: 14.0, gas: 20.8 },
    sublimes: true,
    sublimeK: 3915.15,
    meltK: 3915.15,
    boilK: 4300.15,
    dHfus: 105000,
    dHvap: 355800,
    gamma: 1.66,
    solidProps: { strength: 30, conductivity: 0.25 },
    color: { solid: '#111827', liquid: '#374151', gas: '#6b7280' },
    stroke: '#475569',
    baseValue: 8,
  },
  o2: {
    gasConductivity: 0.027,
    permeance: { polymer: 5, sieve: 1 },
    gas: { key: 'o2', name: '氧气', defaultTemp: 25, color: '#22d3ee', darkColor: '#0891b2' },
    gasDensity: 0.001308,
    jouleThomson: 0.24,
    critical: { tempC: -118.6, bar: 50.4 },
    name: '氧',
    formula: 'O₂',
    molarMass: 31.999,
    density: { solid: 1.42, liquid: 1.14 },
    cp: { solid: 46.0, liquid: 54.0, gas: 0.918 * 31.999 },
    meltK: 54.36,
    boilK: 90.19,
    meltSlope: 0.01,
    dHfus: 444,
    dHvap: 6820,
    gamma: 1.4,
    solidProps: { strength: 5, conductivity: 0.002 },
    color: { solid: '#7dd3fc', liquid: '#38bdf8', gas: '#bae6fd' },
    stroke: '#0284c7',
    baseValue: 10,
  },
  h2: {
    gasConductivity: 0.18,
    permeance: { polymer: 2.8, sieve: 8 },
    gas: { key: 'h2', name: '氢气', defaultTemp: 25, color: '#f472b6', darkColor: '#db2777' },
    gasDensity: 0.0000824,
    jouleThomson: -0.06,
    critical: { tempC: -240, bar: 13 },
    name: '氢',
    formula: 'H₂',
    molarMass: 2.016,
    density: { solid: 0.086, liquid: 0.071 },
    cp: { solid: 12.0, liquid: 19.0, gas: 14.3 * 2.016 },
    meltK: 13.99,
    boilK: 20.28,
    meltSlope: 0.03,
    dHfus: 117,
    dHvap: 904,
    gamma: 1.41,
    solidProps: { strength: 3, conductivity: 0.001 },
    color: { solid: '#e0f2fe', liquid: '#7dd3fc', gas: '#f0f9ff' },
    stroke: '#38bdf8',
    baseValue: 12,
  },
  co: {
    gasConductivity: 0.025,
    permeance: { polymer: 1.1, sieve: 0.7 },
    gas: { key: 'co', defaultTemp: 25, darkColor: '#7c3aed' },
    gasDensity: 0.001145,
    jouleThomson: 0.25,
    critical: { tempC: -140.2, bar: 35 },
    name: '一氧化碳',
    formula: 'CO',
    molarMass: 28.01,
    density: { solid: 0.93, liquid: 0.79 },
    cp: { solid: 48.0, liquid: 60.5, gas: 1.04 * 28.01 },
    meltK: 68.15,
    boilK: 81.65,
    meltSlope: 0.02,
    dHfus: 837,
    dHvap: 6040,
    gamma: 1.4,
    solidProps: { strength: 6, conductivity: 0.002 },
    color: { solid: '#cbd5e1', liquid: '#94a3b8', gas: '#e2e8f0' },
    stroke: '#475569',
    baseValue: 12,
  },
  co2: {
    gasConductivity: 0.017,
    viscosity: 0.12,
    liquidConductivity: 0.12,
    permeance: { polymer: 9, sieve: 2.2 },
    gas: { key: 'co2', defaultTemp: 25, darkColor: '#475569' },
    gasDensity: 0.0018,
    jouleThomson: 1.08,
    critical: { tempC: 31.1, bar: 73.8 },
    tripleCurve: { below: 18, above: 31 },
    liquid: { key: 'liquid_co2', defaultTemp: -40 },
    slPerL: 120,
    name: '二氧化碳',
    formula: 'CO₂',
    molarMass: 44.01,
    density: { solid: 1.56, liquid: 0.77 },
    cp: { solid: 54.0, liquid: 84.0, gas: 0.844 * 44.01 },
    meltK: 216.58,
    boilK: 194.65,
    meltSlope: 0.02,
    triplePBar: 5.18,
    dHfus: 9020,
    dHvap: 25200,
    gamma: 1.29,
    solidProps: { strength: 10, conductivity: 0.004 },
    color: { solid: '#f1f5f9', liquid: '#94a3b8', gas: '#cbd5e1' },
    stroke: '#64748b',
    baseValue: 10,
  },
  so2: {
    gasConductivity: 0.01,
    viscosity: 0.37,
    liquidConductivity: 0.21,
    permeance: { polymer: 8, sieve: 0.45 },
    gas: { key: 'so2', defaultTemp: 25, color: '#eab308', darkColor: '#a16207' },
    gasDensity: 0.00262,
    jouleThomson: 1.3,
    critical: { tempC: 157.6, bar: 78.8 },
    liquid: { key: 'liquid_so2', defaultTemp: -15 },
    slPerL: 120,
    name: '二氧化硫',
    formula: 'SO₂',
    molarMass: 64.066,
    density: { solid: 1.92, liquid: 1.37 },
    cp: { solid: 54.0, liquid: 87.0, gas: 0.62 * 64.066 },
    meltK: 200.45,
    boilK: 263.15,
    meltSlope: 0.012,
    dHfus: 7400,
    dHvap: 24940,
    gamma: 1.29,
    solidProps: { strength: 9, conductivity: 0.005 },
    color: { solid: '#fde047', liquid: '#facc15', gas: '#fef08a' },
    stroke: '#a16207',
    baseValue: 14,
  },
  ch3oh: {
    gasConductivity: 0.016,
    viscosity: 0.55,
    liquidConductivity: 0.2,
    liquid: { key: 'ch3oh', name: '甲醇', formula: 'CH₃OH', defaultTemp: 25, darkColor: '#0f766e' },
    gas: { key: 'ch3oh_vapor', defaultTemp: 84.7 },
    miscible: 'polar',
    flashGroup: 'polar',
    aqueous: true,
    name: '甲醇',
    formula: 'CH₃OH',
    molarMass: 32.04,
    density: { solid: 0.96, liquid: 0.792 },
    cp: { solid: 65.0, liquid: 2.53 * 32.04, gas: 44.1 },
    meltK: 175.55,
    boilK: 337.85,
    meltSlope: 0.01,
    dHfus: 3177,
    dHvap: 35210,
    gamma: 1.2,
    solidProps: { strength: 11, conductivity: 0.005 },
    color: { solid: '#5eead4', liquid: '#2dd4bf', gas: '#99f6e4' },
    stroke: '#0f766e',
    baseValue: 16,
  },
  // Demonstration solid–liquid model for n-hexadecane. Its vapour
  // transport and combustion chemistry are outside the declared phases.
  c16h34: {
    name: '十六烷',
    formula: 'C₁₆H₃₄',
    molarMass: 226.44,
    solidName: '固态十六烷',
    liquid: { key: 'hexadecane', name: '十六烷', defaultTemp: 25 },
    density: { liquid: 0.773, solid: 0.85 },
    cp: { solid: 430, liquid: 500 },
    meltK: 291.32,
    dHfus: 53500,
    liquidConductivity: 0.144,
    viscosity: 3.03,
    solidProps: { strength: 3, conductivity: 0.004 },
    color: { liquid: '#facc68', solid: '#fff1bf' },
    stroke: '#854d0e',
    baseValue: 0,
  },
  h2so4: {
    gasConductivity: 0.018,
    viscosity: 24,
    liquidConductivity: 0.36,
    electrolyte: { acid: true, resistance: 0 },
    miscible: 'polar',
    liquid: { key: 'h2so4', name: '硫酸', formula: 'H₂SO₄', defaultTemp: 25, darkColor: '#65a30d' },
    gas: { key: 'h2so4_vapor', defaultTemp: 357 },
    aqueous: true,
    name: '硫酸',
    formula: 'H₂SO₄',
    molarMass: 98.079,
    density: { solid: 2.1, liquid: 1.84 },
    cp: { solid: 110.0, liquid: 1.42 * 98.079, gas: 83.7 },
    meltK: 283.15,
    boilK: 610.15,
    meltSlope: 0.01,
    dHfus: 10710,
    dHvap: 56000,
    gamma: 1.2,
    solidProps: { strength: 16, conductivity: 0.08 },
    color: { solid: '#bef264', liquid: '#a3e635', gas: '#d9f99d' },
    stroke: '#4d7c0f',
    baseValue: 18,
  },
  pbo2: {
    electrode: { slot: 'cathode' },
    name: '二氧化铅',
    formula: 'PbO₂',
    molarMass: 239.2,
    density: { solid: 9.38, liquid: 8.5 },
    cp: { solid: 0.27 * 239.2, liquid: 78.0, gas: 58.0 },
    meltK: 1161.15,
    boilK: 2200.15,
    decompK: 563.15,
    meltSlope: 0.006,
    dHfus: 28000,
    dHvap: 210000,
    gamma: 1.25,
    solidProps: { strength: 42, conductivity: 0.18 },
    color: { solid: '#7c2d12', liquid: '#9a3412', gas: '#c2410c' },
    stroke: '#431407',
    baseValue: 16,
  },
  pbso4: {
    electrode: { slot: 'either' },
    name: '硫酸铅',
    formula: 'PbSO₄',
    molarMass: 303.26,
    density: { solid: 6.29, liquid: 5.7 },
    cp: { solid: 0.34 * 303.26, liquid: 118.0, gas: 90.0 },
    meltK: 1360.15,
    boilK: 2500.15,
    meltSlope: 0.006,
    dHfus: 40000,
    dHvap: 260000,
    gamma: 1.25,
    solidProps: { strength: 34, conductivity: 0.02 },
    color: { solid: '#e2e8f0', liquid: '#cbd5e1', gas: '#f1f5f9' },
    stroke: '#64748b',
    baseValue: 14,
  },
} as const satisfies Record<string, RecordInput>
type FormKey<T> = T extends { key: infer K extends string } ? K : never
type TransportKeys<T> = T extends RecordInput ? FormKey<T[Extract<keyof T, 'liquid' | 'gas'>]> : never
type DissolvedKey<T> = T extends { dissolved: { key: infer K extends string } } ? K : never
export type DissolvedId = DissolvedKey<(typeof substancesDefinitions)[keyof typeof substancesDefinitions]>
export type TransportId = TransportKeys<(typeof substancesDefinitions)[keyof typeof substancesDefinitions]>
export type SubstanceId = keyof typeof substancesDefinitions
export const SUBSTANCES: Readonly<
  Record<string, SubstanceDefinition> & Record<SubstanceId, SubstanceDefinition>
> = Object.fromEntries(Object.entries(substancesDefinitions).map(([key, d]) => [key, complete(d)])) as Record<
  SubstanceId,
  SubstanceDefinition
>
