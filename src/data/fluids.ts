interface FluidDefinition {
  name: string
  formula: string
  kind: 'liquid' | 'gas'
  density: number
  cp: number
  meltC: number
  boilC: number
  dHvap: number
  meltSlopeBar?: number
  gamma: number
  color: string
  darkColor: string
  defaultTemp: number
  critTempC?: number
  critPressBar?: number
  liqDensity?: number
  liqPress25Bar?: number
}
const fluidsDefinitions = {
  water: {
    name: '水',
    formula: 'H₂O',
    kind: 'liquid',
    density: 1.0,
    cp: 4.184,
    meltC: 0,
    boilC: 100,
    dHvap: 40650,
    meltSlopeBar: -0.0074,
    gamma: 1.33,
    color: '#38bdf8',
    darkColor: '#0284c7',
    defaultTemp: 20,
  },
  co: {
    name: '一氧化碳',
    formula: 'CO',
    kind: 'gas',
    density: 0.001145, // g/cm³ at 25°C, 1 atm (1.145 g/SL)
    cp: 1.04,
    meltC: -205,
    boilC: -191.5,
    critTempC: -140.2,
    critPressBar: 35.0,
    dHvap: 6040,
    meltSlopeBar: 0.02,
    gamma: 1.4,
    color: '#a78bfa',
    darkColor: '#7c3aed',
    defaultTemp: 25,
  },
  co2: {
    name: '二氧化碳',
    formula: 'CO₂',
    kind: 'gas',
    density: 0.0018, // g/cm³ at 25°C, 1 atm (1.80 g/SL)
    liqDensity: 0.77, // g/cm³ when liquefied at ~25°C, >64 bar
    cp: 0.844,
    meltC: -56.6,
    boilC: -78.5,
    critTempC: 31.1,
    critPressBar: 73.8,
    liqPress25Bar: 64.3, // liquefies at ~64.3 bar abs at 25°C
    dHvap: 16500,
    meltSlopeBar: 0.02,
    gamma: 1.29,
    color: '#94a3b8',
    darkColor: '#475569',
    defaultTemp: 25,
  },
  steam: {
    name: '水蒸气',
    formula: 'H₂O(g)',
    kind: 'gas',
    density: 0.000736, // g/cm³ equivalent at 25°C 1atm (18.015 / 24.465 = 0.736 g/SL)
    cp: 2.01,
    meltC: 0,
    boilC: 100,
    dHvap: 40650,
    meltSlopeBar: -0.0074,
    gamma: 1.33,
    color: '#e0f2fe',
    darkColor: '#7dd3fc',
    defaultTemp: 280,
  },
  o2: {
    name: '氧气',
    formula: 'O₂',
    kind: 'gas',
    density: 0.001308, // g/cm³ at 25°C, 1 atm (1.308 g/SL)
    cp: 0.918,
    meltC: -218.8,
    boilC: -183.0,
    critTempC: -118.6,
    critPressBar: 50.4,
    dHvap: 6820,
    meltSlopeBar: 0.01,
    gamma: 1.4,
    color: '#22d3ee',
    darkColor: '#0891b2',
    defaultTemp: 25,
  },
  h2: {
    name: '氢气',
    formula: 'H₂',
    kind: 'gas',
    density: 0.0000824, // g/cm³ at 25°C, 1 atm (0.0824 g/SL)
    cp: 14.3,
    meltC: -259.2,
    boilC: -252.9,
    critTempC: -240.0,
    critPressBar: 13.0,
    dHvap: 904,
    meltSlopeBar: 0.03,
    gamma: 1.41,
    color: '#f472b6',
    darkColor: '#db2777',
    defaultTemp: 25,
  },
  molten_iron: {
    name: '液态铁',
    formula: 'Fe(l)',
    kind: 'liquid',
    density: 6.98,
    cp: 0.82,
    meltC: 1538,
    boilC: 2862,
    dHvap: 340000,
    gamma: 1.2,
    color: '#fb7185',
    darkColor: '#e11d48',
    defaultTemp: 1580,
  },
  molten_copper: {
    name: '液态铜',
    formula: 'Cu(l)',
    kind: 'liquid',
    density: 8.02,
    cp: 0.49,
    meltC: 1085,
    boilC: 2562,
    dHvap: 300400,
    gamma: 1.2,
    color: '#f97316',
    darkColor: '#c2410c',
    defaultTemp: 1120,
  },
  molten_feo: {
    name: '液态氧化亚铁',
    formula: 'FeO(l)',
    kind: 'liquid',
    density: 4.9,
    cp: 0.9,
    meltC: 1377,
    boilC: 3414,
    dHvap: 310000,
    gamma: 1.2,
    color: '#a8a29e',
    darkColor: '#78716c',
    defaultTemp: 1420,
  },
  molten_lead: {
    name: '液态铅',
    formula: 'Pb(l)',
    kind: 'liquid',
    density: 10.66,
    cp: 0.147,
    meltC: 327.5,
    boilC: 1749,
    dHvap: 179500,
    gamma: 1.2,
    color: '#6366f1',
    darkColor: '#3730a3',
    defaultTemp: 380,
  },
  ch3oh: {
    name: '甲醇',
    formula: 'CH₃OH',
    kind: 'liquid',
    density: 0.792,
    cp: 2.53,
    meltC: -97.6,
    boilC: 64.7,
    dHvap: 35210,
    gamma: 1.2,
    color: '#2dd4bf',
    darkColor: '#0f766e',
    defaultTemp: 25,
  },
  so2: {
    name: '二氧化硫',
    formula: 'SO₂',
    kind: 'gas',
    density: 0.00262, // g/cm³ at 25°C, 1 atm (2.62 g/SL)
    liqDensity: 1.37, // g/cm³ when liquefied at ~25°C, >3.9 bar
    cp: 0.62,
    meltC: -72.7,
    boilC: -10.0,
    critTempC: 157.6,
    critPressBar: 78.8,
    liqPress25Bar: 3.9,
    dHvap: 24940,
    meltSlopeBar: 0.015,
    gamma: 1.29,
    color: '#eab308',
    darkColor: '#a16207',
    defaultTemp: 25,
  },
  h2so4: {
    name: '硫酸',
    formula: 'H₂SO₄',
    kind: 'liquid',
    density: 1.84,
    cp: 1.42,
    meltC: 10,
    boilC: 337,
    dHvap: 56000,
    meltSlopeBar: 0.01,
    gamma: 1.2,
    color: '#a3e635',
    darkColor: '#65a30d',
    defaultTemp: 25,
  },
} satisfies Record<string, FluidDefinition>
export type FluidId = keyof typeof fluidsDefinitions
export const FLUIDS: Readonly<Record<string, FluidDefinition> & Record<FluidId, FluidDefinition>> =
  fluidsDefinitions

export function isFluidId(value: string): value is FluidId {
  return Object.hasOwn(FLUIDS, value)
}
