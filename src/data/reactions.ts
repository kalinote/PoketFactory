import { splitPaths, type Couple } from './electrochem'
import { halfReactions } from './redox'
import { ITEMS, type ItemId } from '@/data/items'
import { resolveSubstanceId, SUBSTANCES } from './substances'
import { fusionRules, liquidRules, WATER_HEAT_PER_L } from './phase'
export { WATER_HEAT_PER_L } from './phase'
import type { Amounts } from '@/core/types/material'
export interface Reaction {
  id: string
  name: string
  equation: string
  condition: string
  isPhysical?: boolean
  minTempC?: number
  duration?: number
  /** Signed heat in simulation units, positive into the vessel. */
  heatPerBatch?: number
  solidInputs?: Amounts | null
  liquidInputs?: Amounts | null
  gasInputs?: Amounts | null
  solidOutputs?: ItemId[]
  primaryOutput?: ItemId | null
  gasOutputs?: Amounts | null
  liquidOutputs?: Amounts | null
  useBoilPoint?: string
  useMeltPoint?: string
  summary?: string
  badgeText?: string
  badgeColor?: string
  note?: string
  catalytic?: boolean
  /** Explicit opt-in. Rates are fractions of the configured batch per duration. */
  spatial?: {
    base: number
    maxTempC?: number
    maxBar?: number
    minPartial?: Amounts
    minActivity?: Amounts
    catalyst?: { item: string; boost: number }
    reverseOf?: string
    basis?: string
    coefficient?: number
  }
  // Positive product orders, negative reactant orders. logK is evaluated
  // at referenceK. Use a separate reverse pathway only when data supports it.
  equilibrium?: {
    gas?: Amounts
    liquid?: Amounts
    logK: number
    slope: number
    referenceK: number
    band: number
  }
  contact?: { medium: string; minL: number; minArea: number }
  surface?: {
    solid: string
    gas: string
    label: string
    halfPressure: number
    branch?: { reference: number; splitTemp: number; power: number; excess: boolean }
  }
  minPressBar?: number
  maxGasIn?: Amounts
  machine?: string
  triggerInput?: string | null
}
export interface ProcessRule extends Reaction {
  isPhysical: boolean
  minTempC: number
  duration: number
  heatPerBatch: number
}
// Relative heat per completed batch. Reference load C=480 preserves the
// original tuning for chemical reactions. Boiling uses the continuous model.
// Keep stable save IDs and handling times for the existing stock shapes.
// One discrete charge yields one game litre, just as in pre-R1 factories.
// Melting temperature and heat come from the same phase pair as refreezing.
const chargeProfiles: Record<string, { id: string; duration: number; note?: string }> = {
  iron_ingot: { id: 'iron_melting', duration: 1.4, note: '熔化后经隔热管送入铸造机，或与其他熔融金属混合。' },
  copper_ingot: {
    id: 'copper_melting',
    duration: 1.2,
    note: '可单独铸造铜齿轮，或与液态铁混合铸造铁铜合金齿轮。',
  },
  feo: { id: 'feo_melting', duration: 1.3 },
  lead_ingot: { id: 'lead_melting', duration: 1, note: '通氧时可能发生氧化。要获得液态铅，先隔绝氧气。' },
}

function meltingRules(): ProcessRule[] {
  const rules: ProcessRule[] = []
  for (const key of Object.keys(ITEMS)) {
    const id = resolveSubstanceId(key)
    if (!id) continue
    const s = SUBSTANCES[id]
    const phase = s.liquid && fusionRules.get(s.liquid.key)
    if (!phase || !(phase.fusion > 0) || s.sublimes) continue
    const profile = chargeProfiles[key]
    const meltC = +(s.meltK - 273.15).toFixed(4)
    rules.push({
      id: profile?.id ?? key + '_melting',
      name: s.name + '熔化',
      isPhysical: true,
      equation: s.formula + '(s) === ' + s.formula + '(l)',
      condition: `常压熔点 ${meltC}°C · 随压力变化 · 吸热`,
      minTempC: meltC,
      useMeltPoint: phase.liquid,
      duration: profile?.duration ?? 1,
      solidInputs: { [key]: 1 },
      liquidOutputs: { [phase.liquid]: 1 },
      heatPerBatch: -phase.fusion,
      badgeText: '物理相变',
      badgeColor: s.color.liquid,
      note: profile?.note,
    })
  }
  return rules
}

const steamPerBatch = 0.5 * liquidRules.get('water')!.slPerL
export const EMERGENT_RULES: ProcessRule[] = [
  {
    id: 'water_vaporization',
    name: '水相变汽化',
    isPhysical: true,
    minTempC: 100,
    useBoilPoint: 'water',
    duration: 1.2,
    solidInputs: null,
    liquidInputs: { water: 0.5 }, // 500g H2O(l) = 27.75 mol
    gasInputs: null,
    primaryOutput: null,
    gasOutputs: { steam: steamPerBatch },
    heatPerBatch: -0.5 * WATER_HEAT_PER_L,
    equation: 'H₂O(l) === H₂O(g)',
    condition: 'T ≥ 沸点(P) · 物理相变 · 吸热',
    summary: `0.5 L 水 → ${steamPerBatch} SL 水蒸气`,
  },
  ...meltingRules(),
  {
    id: 'galena_smelting',
    name: '方铅矿氧化炼铅',
    isPhysical: false,
    minTempC: 550,
    duration: 1.4,
    solidInputs: { galena_ore: 1 },
    liquidInputs: null,
    gasInputs: { o2: 240 },
    primaryOutput: 'lead_ingot',
    solidOutputs: ['lead_ingot'],
    gasOutputs: { so2: 240 },
    heatPerBatch: 45600,
    equation: 'PbS + O₂ === Pb + SO₂',
    condition: 'T ≥ 550°C · 氧化放热 · 副产 SO₂ 可制硫酸',
    summary: '方铅矿(1kg) + 240SL O₂ → 铅锭(866g) + 240SL SO₂',
  },
  {
    id: 'lead_dioxide_roasting',
    name: '铅锭氧化制二氧化铅',
    isPhysical: false,
    minTempC: 260,
    duration: 1.3,
    solidInputs: { lead_ingot: 1 },
    liquidInputs: null,
    gasInputs: { o2: 180 },
    primaryOutput: 'pbo2',
    solidOutputs: ['pbo2'],
    gasOutputs: null,
    heatPerBatch: 16800,
    equation: 'Pb + O₂ === PbO₂',
    condition: 'T ≥ 260°C · 需通 O₂ · 制备铅酸电池正极活性料',
    summary: '铅锭(866g) + 180SL O₂ → 二氧化铅(998g)',
  },
  {
    id: 'iron_smelting',
    name: '赤铁矿一氧化碳还原',
    isPhysical: false,
    minTempC: 700,
    duration: 1.5,
    solidInputs: { iron_ore: 1 },
    liquidInputs: null,
    gasInputs: { co: 430 }, // 17.5 mol CO -> 650g Fe (11.64 mol)
    primaryOutput: 'iron_ingot',
    gasOutputs: { co2: 430 },
    heatPerBatch: 12000,
    equation: 'Fe₂O₃ + 3CO === 2Fe + 3CO₂',
    condition: 'T ≥ 700°C · 还原放热',
    summary: '铁矿石(1kg) + 430SL CO → 铁锭(650g) + 430SL CO₂',
  },
  {
    id: 'iron_h2_reduction',
    catalytic: true,
    name: '赤铁矿绿氢直接还原',
    isPhysical: false,
    minTempC: 650,
    duration: 1.5,
    solidInputs: { iron_ore: 1 },
    liquidInputs: null,
    gasInputs: { h2: 430 },
    primaryOutput: 'iron_ingot',
    gasOutputs: { steam: 430 },
    heatPerBatch: -9600,
    equation: 'Fe₂O₃ + 3H₂ === 2Fe + 3H₂O(g)',
    condition: 'T ≥ 650°C · 零碳还原 · 微吸热',
    summary: '铁矿石(1kg) + 430SL H₂ → 铁锭(650g) + 430SL 水蒸气',
  },
  {
    id: 'copper_smelting',
    name: '黄铜矿氧化冶炼',
    isPhysical: false,
    minTempC: 600,
    duration: 1.5,
    solidInputs: { copper_ore: 1 },
    liquidInputs: null,
    gasInputs: { o2: 310 }, // 12.6 mol O2 -> 320g Cu + 360g FeO + 250SL SO2
    primaryOutput: 'copper_ingot',
    solidOutputs: ['copper_ingot', 'feo'],
    gasOutputs: { so2: 250 },
    heatPerBatch: 57600,
    equation: '2CuFeS₂ + 5O₂ === 2Cu + 2FeO + 4SO₂',
    condition: 'T ≥ 600°C · 氧化放热 · 需 2 个固出口 + 1 个气出口',
    summary: '铜矿石(1kg) + 310SL O₂ → 铜锭(320g) + 氧化亚铁(360g) + 250SL SO₂',
  },
  {
    id: 'feo_co_reduction',
    name: '氧化亚铁 CO 还原炼铁',
    isPhysical: false,
    minTempC: 650,
    duration: 1.4,
    solidInputs: { feo: 2 },
    liquidInputs: null,
    gasInputs: { co: 250 },
    primaryOutput: 'iron_ingot',
    solidOutputs: ['iron_ingot'],
    gasOutputs: { co2: 250 },
    heatPerBatch: 7200,
    equation: 'FeO + CO === Fe + CO₂',
    condition: 'T ≥ 650°C · 副产回收 · 微放热',
    summary: '2×氧化亚铁(720g) + 250SL CO → 铁锭(650g) + 250SL CO₂',
  },
  {
    id: 'feo_h2_reduction',
    catalytic: true,
    name: '氧化亚铁绿氢还原炼铁',
    isPhysical: false,
    minTempC: 600,
    duration: 1.4,
    solidInputs: { feo: 2 },
    liquidInputs: null,
    gasInputs: { h2: 250 },
    primaryOutput: 'iron_ingot',
    solidOutputs: ['iron_ingot'],
    gasOutputs: { steam: 250 },
    heatPerBatch: -7200,
    equation: 'FeO + H₂ === Fe + H₂O(g)',
    condition: 'T ≥ 600°C · 零碳副产回收 · 微吸热',
    summary: '2×氧化亚铁(720g) + 250SL H₂ → 铁锭(650g) + 250SL 水蒸气',
  },
  {
    id: 'water_gas_reaction',
    spatial: { base: 1, basis: 'c' },
    catalytic: true,
    surface: { solid: 'coal', gas: 'steam', label: '蒸汽气化', halfPressure: 0.35 },
    name: '高温碳水煤气反应',
    isPhysical: false,
    minTempC: 800,
    duration: 1.5,
    solidInputs: { coal: 1 }, // 500g C = 41.6 mol -> 1020 SL gas
    liquidInputs: null,
    gasInputs: { steam: 1020 },
    primaryOutput: null,
    gasOutputs: { co: 1020, h2: 1020 },
    heatPerBatch: -31200,
    equation: 'C + H₂O(g) === CO + H₂',
    condition: 'T ≥ 800°C · 强吸热',
    summary: '煤炭(500g) + 1020SL 水蒸气 → 1020SL CO + 1020SL H₂',
  },
  {
    id: 'boudouard_reaction',
    catalytic: true,
    surface: { solid: 'coal', gas: 'co2', label: 'CO₂ 还原', halfPressure: 0.35 },
    name: '布杜阿尔高温还原',
    isPhysical: false,
    minTempC: 850,
    duration: 1.5,
    solidInputs: { coal: 1 },
    liquidInputs: null,
    gasInputs: { co2: 1020 },
    primaryOutput: null,
    gasOutputs: { co: 2040 },
    heatPerBatch: -36000,
    equation: 'C + CO₂ === 2CO',
    condition: 'T ≥ 850°C · 强吸热 · CO倍增',
    summary: '煤炭(500g) + 1020SL CO₂ → 2040SL 纯 CO',
  },
  {
    id: 'coal_partial_combustion',
    surface: {
      solid: 'coal',
      gas: 'o2',
      label: '限氧燃烧',
      halfPressure: 0.35,
      branch: { reference: 1020, splitTemp: 550, power: 2, excess: false },
    },
    name: '煤炭限氧不完全燃烧',
    isPhysical: false,
    minTempC: 550,
    duration: 1.4,
    solidInputs: { coal: 1 },
    liquidInputs: null,
    gasInputs: { o2: 510 }, // 510 SL O2 (1020 O-atoms) -> 1020 SL CO (strict O & C conservation)
    primaryOutput: null,
    gasOutputs: { co: 1020 },
    heatPerBatch: 40800,
    equation: '2C + O₂ === 2CO',
    condition: 'T ≥ 550°C · 氧煤比低时占优 · 放热',
    summary: '煤炭(500g) + 510SL O₂ → 1020SL 纯 CO（可用管道阀节流或高碳量触发）',
  },
  {
    id: 'coal_complete_combustion',
    surface: {
      solid: 'coal',
      gas: 'o2',
      label: '完全燃烧',
      halfPressure: 0.35,
      branch: { reference: 1020, splitTemp: 550, power: 2, excess: true },
    },
    name: '煤炭富氧完全燃烧',
    isPhysical: false,
    minTempC: 450,
    duration: 1.4,
    solidInputs: { coal: 1 },
    liquidInputs: null,
    gasInputs: { o2: 1020 },
    primaryOutput: null,
    gasOutputs: { co2: 1020 },
    heatPerBatch: 91200,
    equation: 'C + O₂ === CO₂',
    condition: 'T ≥ 450°C · 氧煤比高时占优 · 强放热',
    summary: '煤炭(500g) + 1020SL O₂ → 1020SL CO₂（高放热可自维持腔温）',
  },
  {
    id: 'h2_combustion',
    spatial: { base: 1, basis: 'h2', coefficient: 2 },
    name: '氢气高温氧化燃烧',
    isPhysical: false,
    minTempC: 500,
    duration: 1.2,
    solidInputs: null,
    liquidInputs: null,
    gasInputs: { h2: 680, o2: 340 },
    primaryOutput: null,
    gasOutputs: { steam: 680 },
    heatPerBatch: 105600,
    equation: '2H₂ + O₂ === 2H₂O(g)',
    condition: 'T ≥ 500°C · 清洁强放热',
    summary: '680SL H₂ + 340SL O₂ → 680SL 高温水蒸气',
  },
  {
    id: 'co2_h2_reduction',
    spatial: {
      base: 0.35,
      basis: 'co2',
      catalyst: { item: 'iron_ingot', boost: 1.5 },
      reverseOf: 'water_gas_shift',
    },
    equilibrium: {
      gas: { co: 1, steam: 1, h2: -1, co2: -1 },
      logK: 0,
      slope: -4900,
      referenceK: 1000,
      band: 0.05,
    },
    catalytic: true,
    name: '逆水煤气变换（CO₂碳循环）',
    isPhysical: false,
    minTempC: 700,
    duration: 1.4,
    solidInputs: null,
    liquidInputs: null,
    gasInputs: { co2: 430, h2: 430 },
    primaryOutput: null,
    gasOutputs: { co: 430, steam: 430 },
    heatPerBatch: -14400,
    equation: 'CO₂ + H₂ ⇌ CO + H₂O(g)',
    condition: 'T ≥ 700°C · 高温或富 CO₂、H₂ 时逆向吸热',
    summary: '430SL CO₂ + 430SL H₂ → 430SL CO + 430SL 水蒸气',
  },
  {
    id: 'sulfuric_acid_synthesis',
    name: '接触法合成硫酸',
    isPhysical: false,
    minTempC: 20,
    duration: 2.0,
    solidInputs: null,
    liquidInputs: { water: 1.5 },
    gasInputs: { so2: 400, o2: 200 },
    primaryOutput: null,
    gasOutputs: null,
    liquidOutputs: { h2so4: 1.6 },
    heatPerBatch: 16800,
    equation: '2SO₂ + O₂ + 2H₂O === 2H₂SO₄',
    condition: 'T ≥ 20°C · 储罐多相合成（搅拌区加速）· 放热',
    summary: '400SL SO₂ + 200SL O₂ + 1.5L 水 → 1.6L 硫酸',
  },
  {
    id: 'methanol_synthesis',
    catalytic: true,
    name: '高压合成气制甲醇',
    isPhysical: false,
    minTempC: 240,
    minPressBar: 5,
    duration: 1.5,
    solidInputs: null,
    liquidInputs: null,
    gasInputs: { co: 300, h2: 600 },
    primaryOutput: null,
    gasOutputs: null,
    liquidOutputs: { ch3oh: 1.4 },
    heatPerBatch: 21600,
    equation: 'CO + 2H₂ === CH₃OH(l)',
    condition: 'T ≥ 240°C · P ≥ 5bar 加压催化合成（建议背压 8~15bar 并充足 CO/H₂）· 放热',
    summary: '300SL CO + 600SL H₂ → 1.4L 液态甲醇',
  },
  {
    id: 'methanol_reforming',
    catalytic: true,
    name: '甲醇水蒸气重整制氢',
    isPhysical: false,
    minTempC: 260,
    duration: 1.4,
    solidInputs: null,
    liquidInputs: { ch3oh: 1.0 },
    gasInputs: { steam: 450 },
    primaryOutput: null,
    gasOutputs: { co2: 260, h2: 780 },
    liquidOutputs: null,
    heatPerBatch: -16800,
    equation: 'CH₃OH + H₂O(g) === CO₂ + 3H₂',
    condition: 'T ≥ 260°C · 吸热 · 液态储氢按需重整',
    summary: '1.0L 甲醇 + 450SL 水蒸气 → 260SL CO₂ + 780SL H₂',
  },
  {
    id: 'water_gas_shift',
    spatial: { base: 0.35, basis: 'co', catalyst: { item: 'iron_ingot', boost: 1.5 } },
    name: '水煤气变换制氢',
    isPhysical: false,
    catalytic: true,
    equilibrium: {
      gas: { co: -1, steam: -1, h2: 1, co2: 1 },
      logK: 0,
      slope: 4900,
      referenceK: 1000,
      band: 0.05,
    },
    minTempC: 350,
    duration: 1.4,
    gasInputs: { co: 430, steam: 430 },
    gasOutputs: { co2: 430, h2: 430 },
    heatPerBatch: 14400,
    equation: 'CO + H₂O(g) ⇌ CO₂ + H₂',
    condition: 'T ≥ 350°C · 低温或富 CO、水蒸气时正向放热',
    summary: '430SL CO + 430SL 蒸汽 ⇌ 430SL CO₂ + 430SL H₂。排出产物可推动变换继续。',
  },
]

// Emergent Electrochemical Cell Systems (通用电化学槽涌现体系)
export interface ElectrochemicalSystem {
  id: string
  name: string
  equation: string
  voltageV: number
  maxKW: number
  desc: string
}
function referenceVoltage(a: string, c: string) {
  const neg = halfReactions.find((r) => r.id === a),
    pos = halfReactions.find((r) => r.id === c)
  if (!neg || !pos) throw new Error('未定义的电极电势')
  return +(pos.potentialV - neg.potentialV).toFixed(4)
}
const systems = {
  h2_o2_fuel_cell: {
    id: 'h2_o2_fuel_cell',
    name: '氢氧燃料电池',
    equation: '2H₂ + O₂ → 2H₂O + 电能',
    voltageV: referenceVoltage('h2', 'o2'),
    maxKW: 160,
    desc: '负极通 H₂、正极通 O₂、槽内加硫酸(满功率)或水(65%功率)及任意电极载体，低温高效直流发电并副产纯水',
  },
  fe_c_voltaic: {
    id: 'fe_c_voltaic',
    name: '铁碳原电池',
    equation: 'Fe + H₂SO₄ → FeSO₄ + H₂↑ + 电能',
    voltageV: referenceVoltage('fe', 'h2'),
    maxKW: 70,
    desc: '铁作负极，煤作正极，硫酸作电解液。额定每块铁锭可用 18 秒，产氢气和硫酸亚铁溶液。',
  },
  fe_cu_voltaic: {
    id: 'fe_cu_voltaic',
    name: '铁-铜伏打原电池',
    equation: 'Fe + H₂SO₄ → FeSO₄ + H₂↑ + 电能',
    voltageV: referenceVoltage('fe', 'h2'),
    maxKW: 95,
    desc: '负极装铁锭、正极装铜锭、注入硫酸电解液，消耗铁锭与硫酸稳定发电并副产氢气和硫酸亚铁溶液',
  },
  lead_acid_battery: {
    id: 'lead_acid_battery',
    name: '铅酸蓄电池',
    equation: 'Pb + PbO₂ + 2H₂SO₄ ⇌ 2PbSO₄ + 2H₂O + 电能',
    voltageV: referenceVoltage('pb', 'pbo2'),
    maxKW: 140,
    desc: '负极装铅锭(Pb)、正极装二氧化铅(PbO₂)、注入硫酸电解液；电网缺电时放电生成硫酸铅与水，电网盈余时自动逆反应充电再生电极与硫酸',
  },
  dmfc_methanol: {
    id: 'dmfc_methanol',
    name: '直接甲醇燃料电池',
    equation: '2CH₃OH + 3O₂ → 2CO₂ + 4H₂O + 电能',
    voltageV: referenceVoltage('methanol', 'o2'),
    maxKW: 185,
    desc: '槽内注入液态甲醇(CH₃OH)、通入氧气(O₂)、加硫酸(满功率185kW)或水(130kW)及任意电极载体，高能量密度液态燃料直流发电并排出 CO₂ 与水',
  },
}

export const ELECTROCHEM_SYSTEMS: Record<string, ElectrochemicalSystem> & typeof systems = systems
// Historical UI labels only. The solver does not consult this list
// when matching half-reactions, calculating potentials or debiting stocks.
const namedSystems: Partial<Record<string, keyof typeof systems>> = {
  h2_o2: 'h2_o2_fuel_cell',
  methanol_o2: 'dmfc_methanol',
  pb_pbo2: 'lead_acid_battery',
  fe_h2_c: 'fe_c_voltaic',
  fe_h2_cu: 'fe_cu_voltaic',
}
export function namedSystem(pair: Couple, collector?: string) {
  const surface = collector && resolveSubstanceId(collector)
  const key = pair.negative.id + '_' + pair.positive.id
  const alias = (surface && namedSystems[key + '_' + surface]) || namedSystems[key]
  return alias ? systems[alias] : undefined
}

export const CHEMICAL_REACTIONS: Record<string, Reaction> = {}
for (const { reaction } of splitPaths) CHEMICAL_REACTIONS[reaction.id] = reaction

for (const r of EMERGENT_RULES) {
  CHEMICAL_REACTIONS[r.id] = {
    ...r,
    machine: 'reactor',
    triggerInput: r.solidInputs ? Object.keys(r.solidInputs)[0] : null,
  }
}

export function getReactionByOutput(outputItem: string) {
  return EMERGENT_RULES.find((r) => r.primaryOutput === outputItem) || null
}
