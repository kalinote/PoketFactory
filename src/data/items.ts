import { SUBSTANCES, resolveSubstanceId, specificHeat } from './substances'

function solidProperties(key: string) {
  const id = resolveSubstanceId(key)
  if (!id) throw new Error('无法识别物品成分 ' + key)
  const s = SUBSTANCES[id]
  const deg = (k: number) => +(k - 273.15).toFixed(4)
  return {
    formula: s.formula,
    density: s.density.solid,
    cp: specificHeat(s, 'solid'),
    meltC: s.sublimes ? undefined : deg(s.meltK),
    boilC: s.sublimes ? undefined : deg(s.boilK),
    dHvap: s.dHvap,
    meltSlopeBar: s.meltSlope,
    sublimes: s.sublimes,
    sublimeC: s.sublimeK && deg(s.sublimeK),
    decompC: s.decompK && deg(s.decompK),
  }
}

interface ItemDefinition {
  name: string
  formula: string
  value: number
  massG: number
  density: number
  cp: number
  color: string
  stroke: string
  shape: string
  meltC?: number
  boilC?: number
  sublimes?: boolean
  sublimeC?: number
  decompC?: number
  dHvap?: number
  meltSlopeBar?: number
}
const itemsDefinitions = {
  iron_ore: {
    ...solidProperties('iron_ore'),
    name: '铁矿石',
    value: 2,
    massG: 1000,
    color: '#60a5fa',
    stroke: '#1e3a8a',
    shape: 'ore',
  },
  copper_ore: {
    ...solidProperties('copper_ore'),
    name: '铜矿石',
    value: 3,
    massG: 1000,
    color: '#fb923c',
    stroke: '#7c2d12',
    shape: 'ore',
  },
  coal: {
    ...solidProperties('coal'),
    name: '煤炭',
    value: 3,
    massG: 500,
    color: '#111827',
    stroke: '#475569',
    shape: 'coal',
  },
  iron_ingot: {
    ...solidProperties('iron_ingot'),
    name: '铁锭',
    value: 6,
    massG: 650,
    color: '#cbd5e1',
    stroke: '#334155',
    shape: 'ingot',
  },
  copper_ingot: {
    ...solidProperties('copper_ingot'),
    name: '铜锭',
    value: 8,
    massG: 320,
    color: '#f59e0b',
    stroke: '#78350f',
    shape: 'ingot',
  },
  feo: {
    ...solidProperties('feo'),
    name: '氧化亚铁',
    value: 2,
    massG: 360,
    color: '#64748b',
    stroke: '#1e293b',
    shape: 'ore',
  },
  galena_ore: {
    ...solidProperties('galena_ore'),
    name: '方铅矿',
    value: 4,
    massG: 1000,
    color: '#a78bfa',
    stroke: '#3b0764',
    shape: 'ore',
  },
  lead_ingot: {
    ...solidProperties('lead_ingot'),
    name: '铅锭',
    value: 9,
    massG: 866,
    color: '#818cf8',
    stroke: '#1e1b4b',
    shape: 'ingot',
  },
  pbo2: {
    ...solidProperties('pbo2'),
    name: '二氧化铅',
    value: 14,
    massG: 998,
    color: '#7c2d12',
    stroke: '#431407',
    shape: 'ore',
  },
  pbso4: {
    ...solidProperties('pbso4'),
    name: '硫酸铅',
    value: 10,
    massG: 1265,
    color: '#e2e8f0',
    stroke: '#64748b',
    shape: 'ore',
  },
  gear: {
    name: '齿轮',
    formula: '机械件',
    value: 18,
    massG: 1300,
    density: 7.87,
    cp: 0.45,
    meltC: 1538,
    boilC: 2862,
    dHvap: 349600,
    meltSlopeBar: 0.003,
    color: '#94a3b8',
    stroke: '#1e293b',
    shape: 'gear',
  },
  circuit: {
    name: '电路板',
    formula: 'Fe/Cu',
    value: 28,
    massG: 970,
    density: 8.2,
    cp: 0.43,
    meltC: 1085,
    boilC: 2562,
    dHvap: 300400,
    meltSlopeBar: 0.004,
    color: '#34d399',
    stroke: '#064e3b',
    shape: 'circuit',
  },
  core: {
    name: '智能核心',
    formula: '',
    value: 95,
    massG: 2270,
    density: 8.01,
    cp: 0.44,
    meltC: 1085,
    boilC: 2562,
    dHvap: 300400,
    meltSlopeBar: 0.004,
    color: '#c084fc',
    stroke: '#4c1d95',
    shape: 'core',
  },
  package: {
    name: '货包',
    formula: 'PKG',
    value: 0,
    massG: 200,
    density: 2.0,
    cp: 0.6,
    meltC: 2400,
    color: '#d97706',
    stroke: '#78350f',
    shape: 'package',
  },
  canister: {
    name: '流体罐',
    formula: 'CAN',
    value: 0,
    massG: 350,
    density: 4.5,
    cp: 0.5,
    meltC: 2400,
    color: '#38bdf8',
    stroke: '#0f172a',
    shape: 'canister',
  },
} satisfies Record<string, ItemDefinition>
export type ItemId = keyof typeof itemsDefinitions
export const ITEMS: Readonly<Record<string, ItemDefinition> & Record<ItemId, ItemDefinition>> =
  itemsDefinitions

export function isItemId(value: string): value is ItemId {
  return Object.hasOwn(ITEMS, value)
}
