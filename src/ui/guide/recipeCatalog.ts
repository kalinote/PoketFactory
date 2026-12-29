import { formatMass } from '@/buildings/items'
import { formatPower } from '@/core/format'
import type { Amounts } from '@/core/types/material'
import {
  ELECTROLYZER_WATER_LS,
  INTAKE_RATE_LS,
  MINER_TIME,
  PUMP_RATE_LS,
  SMELT_TIME,
  TURBINE_MAX_KW,
} from '@/data/balance'
import { motors } from '@/data/components'
import { moduleLimits } from '@/data/membranes'
import { splitPaths } from '@/data/electrochem'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import type { ProcessRule } from '@/data/reactions'
import { ELECTROCHEM_SYSTEMS, EMERGENT_RULES } from '@/data/reactions'
import { ASSEMBLER_RECIPES } from '@/data/recipes'

interface RecipeBase {
  fluids?: string[]
  rule?: ProcessRule
  id: string
  category: string
  tagLabel: string
  time: number
  inputs: Amounts
}
export type GuideRecipe = RecipeBase &
  (
    | {
        output: string
        note: string
        isThermal?: boolean
        isMechCraft?: boolean
        gasNeed?: Amounts | null
        gasProd?: Amounts | null
      }
    | {
        output: null
        customFormula: string
        customMeta: string
        customEq?: string
        badgeText?: string
        badgeColor?: string
      }
  )
function formatEmergentRuleFormula(rule: ProcessRule) {
  const lhs = []
  if (rule.solidInputs) {
    for (const [k, cnt] of Object.entries(rule.solidInputs)) {
      const d = ITEMS[k]
      lhs.push(d ? `${d.name}(${formatMass(d.massG * cnt)})` : `${k}×${cnt}`)
    }
  }
  if (rule.liquidInputs) {
    for (const [k, amt] of Object.entries(rule.liquidInputs)) {
      const d = FLUIDS[k]
      lhs.push(d ? `${d.name} ${amt}L` : `${k} ${amt}L`)
    }
  }
  if (rule.gasInputs) {
    for (const [k, amt] of Object.entries(rule.gasInputs)) {
      const d = FLUIDS[k]
      lhs.push(d ? `${amt}SL ${d.formula}` : `${amt}SL ${k}`)
    }
  }
  const rhs = []
  const outSolids = rule.solidOutputs ? rule.solidOutputs : rule.primaryOutput ? [rule.primaryOutput] : []
  for (const ok of outSolids) {
    const d = ITEMS[ok]
    if (d) rhs.push(`${d.name}(${formatMass(d.massG)})`)
  }
  if (rule.gasOutputs) {
    for (const [k, amt] of Object.entries(rule.gasOutputs)) {
      const d = FLUIDS[k]
      rhs.push(d ? `${amt}SL ${d.formula}` : `${amt}SL ${k}`)
    }
  }
  for (const [key, amount] of Object.entries(rule.liquidOutputs ?? {}))
    rhs.push(`${FLUIDS[key]?.name ?? key} ${amount}L`)
  return `${lhs.join(' + ')} → ${rhs.join(' + ')}`
}

function createRecipeList() {
  const list: GuideRecipe[] = []
  const seenPrimaryOut = new Set<string>()

  // 1. Dynamically derive all thermal/phase/chemical rules directly from EMERGENT_RULES (Single Source of Truth)
  for (const rule of EMERGENT_RULES) {
    const heat = rule.heatPerBatch
    const cat = rule.isPhysical ? 'phase' : heat >= 0 ? 'exothermic' : 'endothermic'
    const condition =
      rule.condition +
      (rule.catalytic ? ' · 可用催化加速区' : '') +
      (rule.spatial
        ? ' · 空间反应 · ' +
          (rule.surface
            ? '穿板料口送入固体，保持料面露出'
            : rule.contact || rule.liquidInputs
              ? '气体与液面接触'
              : '同格混合气体') +
          (rule.spatial.catalyst ? ' · 催化面 ' + ITEMS[rule.spatial.catalyst.item]!.name : '')
        : '')
    const tempStr = rule.useBoilPoint ? 'T≥沸点(P)' : rule.useMeltPoint ? 'T≥熔点(P)' : `T≥${rule.minTempC}°C`
    const tagPrefix = rule.isPhysical ? '物理相变' : heat >= 0 ? '放热' : '吸热'
    const badgeText = heat >= 0 ? '放热' : '吸热'
    const badgeColor = rule.isPhysical ? '#7dd3fc' : heat >= 0 ? '#fb923c' : '#38bdf8'

    // First solid-output rule for each ingot binds id=outputItem so Goal -> Recipe chain jump works seamlessly
    if (rule.primaryOutput && rule.solidInputs) {
      const alternate = seenPrimaryOut.has(rule.primaryOutput)
      seenPrimaryOut.add(rule.primaryOutput)
      list.push({
        id: alternate ? 'rxn_' + rule.id : rule.primaryOutput,
        rule,
        category: cat,
        tagLabel: `${tagPrefix} · ${tempStr}`,
        isThermal: true,
        time: rule.duration || SMELT_TIME,
        inputs: { ...rule.solidInputs },
        output: rule.primaryOutput,
        gasNeed: rule.gasInputs || null,
        gasProd: rule.gasOutputs || null,
        note: condition,
      })
    } else {
      list.push({
        id: 'rxn_' + rule.id,
        rule,
        category: cat,
        tagLabel: `${tagPrefix} · ${tempStr}`,
        badgeText,
        badgeColor,
        time: rule.duration || SMELT_TIME,
        inputs: rule.solidInputs ? { ...rule.solidInputs } : {},
        output: null,
        customFormula: formatEmergentRuleFormula(rule),
        customMeta: `${rule.name} · ${condition}`,
        customEq: rule.equation,
      })
    }
  }

  // 2. Non-chamber physical phase / thermodynamic laws (derived from FLUIDS constants)
  const wDef = FLUIDS.water
  const co2Def = FLUIDS.co2
  const gases = Object.keys(FLUIDS).filter((k) => FLUIDS[k]?.kind === 'gas')
  list.push(
    {
      id: 'rxn_co2_absorption',
      category: 'phase',
      tagLabel: '储罐 · 可逆吸收',
      badgeText: '吸收放热',
      badgeColor: '#22d3aa',
      time: 1,
      inputs: {},
      output: null,
      customFormula: '水 + CO₂ ⇌ 富碳水溶液',
      customMeta:
        '低温、高 CO₂ 分压有利吸收。底口送液到另一只罐，升温或泄压可回收气体。每升富碳水溶液携带 4 SL CO₂。',
    },
    {
      id: 'rxn_distillation',
      category: 'phase',
      tagLabel: '储罐 · 分级冷凝',
      badgeText: '气液平衡',
      badgeColor: '#7dd3fc',
      time: 1,
      inputs: {},
      output: null,
      customFormula: '水 + 甲醇 ⇌ 富甲醇蒸气 + 富水残液',
      customMeta:
        '釜底加热，蒸气穿过多孔板进入冷端。集液格分设两条降液支路，一路进接收罐，一路回到接触仓。从「检查 → 馏出与回流」对比相同采出量的纯度。',
    },
    {
      id: 'rxn_water_cond',
      category: 'phase',
      tagLabel: '冷凝相变 · T<沸点(P)',
      badgeText: '放热冷凝',
      badgeColor: '#7dd3fc',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: `${FLUIDS.steam.name} ${FLUIDS.steam.formula} → ${wDef.name} ${wDef.formula}(l)（1SL = ${(FLUIDS.steam.density * 1000).toFixed(3)}g）`,
      customMeta: `触发条件：纯水蒸气冷却至实时压力沸点以下（常压 ${wDef.boilC}°C）自动冷凝`,
      customEq: 'H₂O(g) === H₂O(l)  (T < T_b(P))',
    },
    {
      id: 'rxn_co2_liq',
      category: 'phase',
      tagLabel: `高压液化 · P>${co2Def.liqPress25Bar}bar`,
      badgeText: `T≤${co2Def.critTempC}°C`,
      badgeColor: '#c084fc',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: `气态 ${co2Def.formula}(g) → 液态 ${co2Def.formula}(l)（ρ = ${co2Def.liqDensity} g/cm³）`,
      customMeta: `触发条件：温度 ≤ 临界温度 ${co2Def.critTempC}°C 且绝对压力 > ${co2Def.liqPress25Bar} bar（临界压 ${co2Def.critPressBar} bar）`,
      customEq: `CO₂(g) === CO₂(l)  (T ≤ ${co2Def.critTempC}°C, P > ${co2Def.liqPress25Bar} bar)`,
    },
    {
      id: 'rxn_thermal_exp',
      category: 'phase',
      tagLabel: '膨胀做功 · 高温/高压',
      badgeText: `最高 +${formatPower(TURBINE_MAX_KW)}`,
      badgeColor: '#34d399',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: '高温/高压气体 (T≥110°C 或 ΔP>0.3bar) → 膨胀降温 + 电能',
      customMeta: `气轮机用热力叶轮回收蒸汽能量，或用膨胀级在高低压管之间取功。减压阀仅节流。`,
      customEq: 'ΔH + VΔP → W_elec',
    },
    {
      id: 'rxn_membrane',
      fluids: gases,
      category: 'phase',
      tagLabel: '膜分离 · 混合气',
      badgeText: `最高 ${moduleLimits.feed} SL/s`,
      badgeColor: '#a78bfa',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: '加压混合气 → 渗透气 + 滞留气',
      customMeta: `膜材、面积、温度与分压差决定各组分通过量。渗透侧和滞留侧都可能含多种气体。`,
      customEq: '聚合物膜可富氧，分子筛膜可富氢，等渗透膜可作对照。',
    },
    ...splitPaths.map(({ feed, feedName, anode, cathode, guideId, reaction }): GuideRecipe => {
      const outputs = [cathode, anode]
        .map((p) => `${+(p.amount * ELECTROLYZER_WATER_LS).toFixed(2)} SL ${FLUIDS[p.key]?.formula}`)
        .join(' + ')
      return {
        id: guideId,
        fluids: [feed, cathode.key, anode.key],
        category: 'electro',
        tagLabel: '电化学 · ' + reaction.name,
        badgeText: `${ELECTROLYZER_WATER_LS} L/s`,
        badgeColor: '#f472b6',
        time: 1,
        inputs: {},
        output: null,
        customFormula: `${feedName} ${ELECTROLYZER_WATER_LS} L → ${outputs}`,
        customMeta: `电化学槽 · 外加电解 · ${reaction.condition} · 满载 ${formatPower(motors.electrolyzer.ratedKW)} · 分极收集或共室混出`,
        customEq: reaction.equation,
      }
    }),
    {
      id: 'ec_h2_o2',
      category: 'electro',
      tagLabel: '电化学槽 · 氢氧燃料电池',
      badgeText: `${ELECTROCHEM_SYSTEMS.h2_o2_fuel_cell.voltageV}V · +${ELECTROCHEM_SYSTEMS.h2_o2_fuel_cell.maxKW}kW`,
      badgeColor: '#38bdf8',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: 'H₂ + O₂ + 硫酸/水 (+电极载体) → 纯水 H₂O(l) + 直流电',
      customMeta: ELECTROCHEM_SYSTEMS.h2_o2_fuel_cell.desc,
      customEq: ELECTROCHEM_SYSTEMS.h2_o2_fuel_cell.equation,
    },
    {
      id: 'ec_dmfc',
      category: 'electro',
      tagLabel: '电化学槽 · 直接甲醇燃料电池',
      badgeText: `${ELECTROCHEM_SYSTEMS.dmfc_methanol.voltageV}V · +${ELECTROCHEM_SYSTEMS.dmfc_methanol.maxKW}kW`,
      badgeColor: '#2dd4bf',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: '液态甲醇 CH₃OH + O₂ + 硫酸/水 (+电极载体) → CO₂ + H₂O(l) + 直流电',
      customMeta: ELECTROCHEM_SYSTEMS.dmfc_methanol.desc,
      customEq: ELECTROCHEM_SYSTEMS.dmfc_methanol.equation,
    },
    {
      id: 'ec_lead_acid',
      category: 'electro',
      tagLabel: '电化学槽 · 可逆铅酸蓄电池',
      badgeText: `${ELECTROCHEM_SYSTEMS.lead_acid_battery.voltageV}V · +140/-120kW`,
      badgeColor: '#a3e635',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: '负极 Pb + 正极 PbO₂ + 硫酸 ⇌ 硫酸铅 PbSO₄ + 水（自动调峰/强充/强放）',
      customMeta: ELECTROCHEM_SYSTEMS.lead_acid_battery.desc,
      customEq: ELECTROCHEM_SYSTEMS.lead_acid_battery.equation,
    },
    {
      id: 'ec_fe_c',
      category: 'electro',
      tagLabel: '电化学槽 · 铁碳原电池',
      badgeText: `${ELECTROCHEM_SYSTEMS.fe_c_voltaic.voltageV}V · +${ELECTROCHEM_SYSTEMS.fe_c_voltaic.maxKW}kW`,
      badgeColor: '#87c6a5',
      time: 1,
      inputs: {},
      output: null,
      customFormula: '负极 Fe + 正极煤 + 硫酸 → 氢气 + 硫酸亚铁溶液 + 直流电',
      customMeta: ELECTROCHEM_SYSTEMS.fe_c_voltaic.desc,
      customEq: ELECTROCHEM_SYSTEMS.fe_c_voltaic.equation,
    },
    {
      id: 'ec_fe_cu',
      category: 'electro',
      tagLabel: '电化学槽 · 铁-铜伏打原电池',
      badgeText: `${ELECTROCHEM_SYSTEMS.fe_cu_voltaic.voltageV}V · +${ELECTROCHEM_SYSTEMS.fe_cu_voltaic.maxKW}kW`,
      badgeColor: '#fb923c',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: '负极 Fe + 正极 Cu + 硫酸 → 氢气 + 硫酸亚铁溶液 + 直流电',
      customMeta: ELECTROCHEM_SYSTEMS.fe_cu_voltaic.desc,
      customEq: ELECTROCHEM_SYSTEMS.fe_cu_voltaic.equation,
    },
    {
      id: 'iron_ore',
      category: 'mech',
      tagLabel: '自然资源 · 矿脉',
      time: MINER_TIME,
      inputs: {},
      output: 'iron_ore',
      note: `条件：铁矿脉（常温固态 ${ITEMS.iron_ore.formula}）`,
    },
    {
      id: 'copper_ore',
      category: 'mech',
      tagLabel: '自然资源 · 矿脉',
      time: MINER_TIME,
      inputs: {},
      output: 'copper_ore',
      note: `条件：铜矿脉（常温固态 ${ITEMS.copper_ore.formula}）`,
    },
    {
      id: 'coal',
      category: 'mech',
      tagLabel: '自然资源 · 矿脉',
      time: MINER_TIME,
      inputs: {},
      output: 'coal',
      note: `条件：煤矿脉（常温固态碳 ${ITEMS.coal.formula}）`,
    },
    {
      id: 'galena_ore',
      category: 'mech',
      tagLabel: '自然资源 · 矿脉',
      time: MINER_TIME,
      inputs: {},
      output: 'galena_ore',
      note: `条件：方铅矿脉（常温固态硫化铅 ${ITEMS.galena_ore.formula}，氧化炼铅副产 SO₂）`,
    },
    {
      id: 'fluid_water',
      category: 'mech',
      tagLabel: '自然资源 · 水域',
      badgeText: `${wDef.defaultTemp}°C · ${PUMP_RATE_LS}L/s`,
      badgeColor: wDef.color,
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: `天然水域 → 液态${wDef.name} ${wDef.formula}(l)`,
      customMeta: `条件：水域采集 · 初始 ${wDef.defaultTemp}°C · ρ${wDef.density}g/cm³ · cp ${wDef.cp} J/(g·K)`,
      customEq: '排液口向水域排液后，附近水泵会抽到混合后的水。',
    },
    {
      id: 'fluid_air',
      fluids: gases,
      category: 'mech',
      tagLabel: '自然资源 · 大气',
      badgeText: `基准 ${INTAKE_RATE_LS} SL/s`,
      badgeColor: FLUIDS.o2.color,
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: `当地气体 → 鼓风机 → 同比例混合气`,
      customMeta: `流量取决于当地气体库存、转速、供电和出口余量。需要高纯氧可用分极电解。`,
      customEq: '混合进气保留当地组分。打开空气图层检查气源、氧分压与废气回流。',
    },
  )

  // 3. Mechanical assembly derived directly from ASSEMBLER_RECIPES
  for (const rec of Object.values(ASSEMBLER_RECIPES)) {
    list.push({
      id: rec.id,
      category: 'mech',
      tagLabel: '机械装配 · 加工合成',
      isMechCraft: true,
      time: rec.time,
      inputs: rec.inputs,
      output: rec.id,
      note: rec.machineForm
        ? '铁基锭强度 ≥ 60。成品保留材质与机加工来源，不计铸造任务。'
        : rec.stock?.gear
          ? '需要强度 ≥ 60 的金属齿轮。铸造件、机加工件均可。'
          : '固态零件组装，继承来料余温。',
    })
  }
  return list
}

export const GUIDE_RECIPES = createRecipeList()
