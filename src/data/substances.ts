import type { Amounts, EvaluatedMaterial } from '@/core/types/material'
import { AMBIENT_TEMP, P_ATM_BAR } from '@/data/balance'

// 5-Stage Multi-Dimensional Main Progression (Step 1 v28)
// ===== Unified Substance, Form, Tag & Real-Time Phase Engine (v1) =====
const K_ZERO = 273.15

export const AMBIENT_K = AMBIENT_TEMP + K_ZERO
// 298.15 K
export const P_ATM_ABS = P_ATM_BAR
// 1.01325 bar_abs

export function cToK(c: number) {
  return (typeof c === 'number' && Number.isFinite(c) ? c : AMBIENT_TEMP) + K_ZERO
}

export function kToC(k: number) {
  return (typeof k === 'number' && Number.isFinite(k) ? k : AMBIENT_K) - K_ZERO
}

// Single source of truth for all chemical substances (no hardcoded static solid/liquid/gas identity)
interface SubstanceDefinition {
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
const substancesDefinitions = {
  h2o: {
    name: '水',
    formula: 'H₂O',
    molarMass: 18.015,
    density: { solid: 0.917, liquid: 1.0 },
    cp: { solid: 37.6, liquid: 75.3, gas: 33.6 },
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
    name: '铁',
    formula: 'Fe',
    molarMass: 55.845,
    density: { solid: 7.87, liquid: 6.98 },
    cp: { solid: 25.1, liquid: 46.0, gas: 25.7 },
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
    name: '铜',
    formula: 'Cu',
    molarMass: 63.546,
    density: { solid: 8.96, liquid: 8.02 },
    cp: { solid: 24.4, liquid: 31.4, gas: 20.8 },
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
    name: '铅',
    formula: 'Pb',
    molarMass: 207.2,
    density: { solid: 11.34, liquid: 10.66 },
    cp: { solid: 26.7, liquid: 30.6, gas: 20.8 },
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
    name: '氧化亚铁',
    formula: 'FeO',
    molarMass: 71.844,
    density: { solid: 5.74, liquid: 4.9 },
    cp: { solid: 48.1, liquid: 64.6, gas: 44.0 },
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
    cp: { solid: 103.8, liquid: 120.0, gas: 90.0 },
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
    cp: { solid: 99.1, liquid: 112.0, gas: 88.0 },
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
    cp: { solid: 50.2, liquid: 60.0, gas: 44.0 },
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
    name: '碳',
    formula: 'C',
    molarMass: 12.011,
    density: { solid: 1.4, liquid: 1.35 },
    cp: { solid: 8.53, liquid: 14.0, gas: 20.8 },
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
    name: '氧',
    formula: 'O₂',
    molarMass: 31.999,
    density: { solid: 1.42, liquid: 1.14 },
    cp: { solid: 46.0, liquid: 54.0, gas: 29.4 },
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
    name: '氢',
    formula: 'H₂',
    molarMass: 2.016,
    density: { solid: 0.086, liquid: 0.071 },
    cp: { solid: 12.0, liquid: 19.0, gas: 28.8 },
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
    name: '一氧化碳',
    formula: 'CO',
    molarMass: 28.01,
    density: { solid: 0.93, liquid: 0.79 },
    cp: { solid: 48.0, liquid: 60.5, gas: 29.1 },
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
    name: '二氧化碳',
    formula: 'CO₂',
    molarMass: 44.01,
    density: { solid: 1.56, liquid: 1.1 },
    cp: { solid: 54.0, liquid: 84.0, gas: 37.1 },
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
    name: '二氧化硫',
    formula: 'SO₂',
    molarMass: 64.066,
    density: { solid: 1.92, liquid: 1.46 },
    cp: { solid: 54.0, liquid: 87.0, gas: 39.9 },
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
    name: '甲醇',
    formula: 'CH₃OH',
    molarMass: 32.04,
    density: { solid: 0.96, liquid: 0.792 },
    cp: { solid: 65.0, liquid: 81.1, gas: 44.1 },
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
  h2so4: {
    name: '硫酸',
    formula: 'H₂SO₄',
    molarMass: 98.079,
    density: { solid: 2.1, liquid: 1.84 },
    cp: { solid: 110.0, liquid: 138.9, gas: 83.7 },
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
    name: '二氧化铅',
    formula: 'PbO₂',
    molarMass: 239.2,
    density: { solid: 9.38, liquid: 8.5 },
    cp: { solid: 64.6, liquid: 78.0, gas: 58.0 },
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
    name: '硫酸铅',
    formula: 'PbSO₄',
    molarMass: 303.26,
    density: { solid: 6.29, liquid: 5.7 },
    cp: { solid: 103.2, liquid: 118.0, gas: 90.0 },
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
} satisfies Record<string, SubstanceDefinition>
export type SubstanceId = keyof typeof substancesDefinitions
export const SUBSTANCES: Readonly<
  Record<string, SubstanceDefinition> & Record<SubstanceId, SubstanceDefinition>
> = substancesDefinitions

export const SUBSTANCE_LIST = Object.keys(SUBSTANCES)

// Canonical alias map so any fluid/solid key resolves cleanly to SUBSTANCES
export const SUBSTANCE_ALIASES: Record<string, SubstanceId> = {
  water: 'h2o',
  steam: 'h2o',
  ch3oh_vapor: 'ch3oh',
  liquid_so2: 'so2',
  liquid_co2: 'co2',
  lead_vapor: 'pb',
  iron_vapor: 'fe',
  copper_vapor: 'cu',
  feo_vapor: 'feo',
  h2so4_vapor: 'h2so4',

  ice: 'h2o',
  h2o: 'h2o',
  molten_iron: 'fe',
  iron_ingot: 'fe',
  fe: 'fe',
  molten_copper: 'cu',
  copper_ingot: 'cu',
  cu: 'cu',
  molten_lead: 'pb',
  lead_ingot: 'pb',
  pb: 'pb',
  molten_feo: 'feo',
  feo: 'feo',
  iron_ore: 'fe2o3',
  fe2o3: 'fe2o3',
  copper_ore: 'cufes2',
  cufes2: 'cufes2',
  galena_ore: 'pbs',
  pbs: 'pbs',
  coal: 'c',
  c: 'c',
  methanol: 'ch3oh',
  ch3oh: 'ch3oh',
  o2: 'o2',
  h2: 'h2',
  co: 'co',
  co2: 'co2',
  so2: 'so2',
  h2so4: 'h2so4',
  pbo2: 'pbo2',
  pbso4: 'pbso4',
}

// Base item forms (shape & craft geometry orthogonal to material composition)
interface Form {
  id: string
  name: string
  shape: string
  stdVolL: number
  craftMult?: number
  isAssembly?: boolean
}
export const FORMS: Readonly<Record<string, Form> & Record<'gear', Form>> = {
  chunk: { id: 'chunk', name: '矿块', shape: 'ore', stdVolL: 0.2, craftMult: 1.0 },
  ingot: { id: 'ingot', name: '锭', shape: 'ingot', stdVolL: 0.08, craftMult: 1.1 },
  gear: { id: 'gear', name: '齿轮', shape: 'gear', stdVolL: 0.16, craftMult: 1.35 },
  circuit: { id: 'circuit', name: '电路板', shape: 'circuit', stdVolL: 0.12, isAssembly: true },
  core: { id: 'core', name: '智能核心', shape: 'core', stdVolL: 0.28, isAssembly: true },
}

export const FORM_LIST = Object.keys(FORMS)

// Thin override table for rare vernacular names or nonlinear alloy synergy
export const ENTITY_OVERRIDES: {
  match(form: string, comp: Amounts, primarySub: string, entity: EvaluatedMaterial): boolean
  apply(entity: EvaluatedMaterial): void
}[] = [
  {
    match: (form, comp, primarySub) => form === 'gear' && primarySub === 'h2o' && (comp.h2o || 0) >= 0.9,
    apply: (ev) => {
      ev.label = '冰'
      ev.fullName = '冰齿轮'
    },
  },
  {
    match: (_form, comp) => (comp.fe || 0) >= 0.12 && (comp.cu || 0) >= 0.12,
    apply: (ev) => {
      ev.strength = Math.min(100, Math.round(ev.strength * 1.25))
      ev.value = Math.round(ev.value * 1.25)
    },
  },
]

export const TAG_LABELS: Record<string, string> = {
  cryogenic: '低温',
  refractory: '耐热',
  high_strength: '高强',
  conductive: '良导',
  composite: '复合',
  metallic: '金属',
}
