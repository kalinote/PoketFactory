import { ASSEMBLER_RECIPES } from '@/data/recipes'
import {
  CHEMICAL_REACTIONS,
  ELECTROCHEM_SYSTEMS,
  EMERGENT_RULES,
  getReactionByOutput,
} from '@/data/reactions'
import {
  ELECTROLYZER_WATER_LS,
  GAS_SEP_RATE_SLS,
  INTAKE_RATE_LS,
  MINER_TIME,
  PUMP_RATE_LS,
  REGULATOR_MAX_KW,
  SMELT_TIME,
  TURBINE_MAX_KW,
} from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { POWER_DEMAND } from '@/data/buildings'
import { formatMass, formatVolume, getItemVolumeCm3 } from '@/buildings/items'
import { formatPower } from '@/core/format'
import { ui } from '@/ui/state'

function formatEmergentRuleFormula(rule) {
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
  return `${lhs.join(' + ')} → ${rhs.join(' + ')}`
}

function getAllRecipes() {
  const list = []
  const seenPrimaryOut = new Set()

  // 1. Dynamically derive all thermal/phase/chemical rules directly from EMERGENT_RULES (Single Source of Truth)
  for (const rule of EMERGENT_RULES) {
    const dT = rule.deltaTempC || 0
    const cat = rule.isPhysical ? 'phase' : dT >= 0 ? 'exothermic' : 'endothermic'
    const tempStr = rule.useBoilPoint ? 'T≥沸点(P)' : `T≥${rule.minTempC}°C`
    const tagPrefix = rule.isPhysical ? '🌡️ 物理相变' : dT >= 0 ? '🔥 放热' : '❄️ 吸热'
    const badgeText = `${dT >= 0 ? '+' : ''}${dT}°C`
    const badgeColor = rule.isPhysical ? '#7dd3fc' : dT >= 0 ? '#fb923c' : '#38bdf8'

    // First solid-output rule for each ingot binds id=outputItem so Goal -> Recipe chain jump works seamlessly
    if (rule.primaryOutput && !seenPrimaryOut.has(rule.primaryOutput) && rule.solidInputs) {
      seenPrimaryOut.add(rule.primaryOutput)
      list.push({
        id: rule.primaryOutput,
        category: cat,
        tagLabel: `${tagPrefix} · ${tempStr}`,
        isThermal: true,
        time: rule.duration || SMELT_TIME,
        inputs: { ...rule.solidInputs },
        output: rule.primaryOutput,
        gasNeed: rule.gasInputs || null,
        gasProd: rule.gasOutputs || null,
        note: `${rule.condition}`,
      })
    } else {
      list.push({
        id: 'rxn_' + rule.id,
        category: cat,
        tagLabel: `${tagPrefix} · ${tempStr}`,
        badgeText,
        badgeColor,
        time: rule.duration || SMELT_TIME,
        inputs: rule.solidInputs ? { ...rule.solidInputs } : {},
        output: null,
        customFormula: formatEmergentRuleFormula(rule),
        customMeta: `${rule.name} · ${rule.condition}`,
        customEq: rule.equation,
      })
    }
  }

  // 2. Non-chamber physical phase / thermodynamic laws (derived from FLUIDS constants)
  const wDef = FLUIDS.water
  const co2Def = FLUIDS.co2
  const o2Def = FLUIDS.o2
  list.push(
    {
      id: 'rxn_water_cond',
      category: 'phase',
      tagLabel: '🌡️ 冷凝相变 · T<沸点(P)',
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
      tagLabel: `🌡️ 高压液化 · P>${co2Def.liqPress25Bar}bar`,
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
      tagLabel: '🌡️ 膨胀做功 · 高温/高压',
      badgeText: `最高 +${formatPower(TURBINE_MAX_KW)}`,
      badgeColor: '#34d399',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: '高温/高压气体 (T≥110°C 或 ΔP>0.3bar) → 膨胀降温 + 电能',
      customMeta: `触发条件：气体存在足够焓差或压差 · 绝热膨胀降温并回收电能（减压最高 +${formatPower(REGULATOR_MAX_KW)}，气轮最高 +${formatPower(TURBINE_MAX_KW)}）`,
      customEq: 'ΔH + VΔP → W_elec',
    },
    {
      id: 'rxn_gas_sep',
      category: 'phase',
      tagLabel: '🌡️ 物理分离 · 混合气',
      badgeText: `${GAS_SEP_RATE_SLS}SL/s`,
      badgeColor: '#a78bfa',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: '多组分混合气体 → 目标纯气 (CO/CO₂/O₂/H₂/汽) + 余气',
      customMeta: `触发条件：消耗分离电能 ${formatPower(POWER_DEMAND.gas_sep)}，按目标组分物理分离`,
      customEq: 'Mix(A, B, ...) → Pure(A) + Rest(B, ...)',
    },
    {
      id: 'rxn_electrolysis',
      category: 'electro',
      tagLabel: '⚡ 电化学 · 直流电解',
      badgeText: `${ELECTROLYZER_WATER_LS}L/s`,
      badgeColor: '#f472b6',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: `液态水 ${wDef.formula}(l) ${ELECTROLYZER_WATER_LS}L/s → ${(ELECTROLYZER_WATER_LS * 1358.7).toFixed(0)}SL H₂ + ${(ELECTROLYZER_WATER_LS * 679.3).toFixed(0)}SL O₂`,
      customMeta: `触发条件：液态水通电电解（${formatPower(POWER_DEMAND.electrolyzer)}）· 严格 2:1 摩尔比`,
      customEq: CHEMICAL_REACTIONS.water_electrolysis.equation,
    },
    {
      id: 'ec_h2_o2',
      category: 'electro',
      tagLabel: '⚡ 电化学槽 · 氢氧燃料电池',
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
      tagLabel: '⚡ 电化学槽 · 直接甲醇燃料电池',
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
      tagLabel: '⚡ 电化学槽 · 可逆铅酸蓄电池',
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
      id: 'ec_fe_cu',
      category: 'electro',
      tagLabel: '⚡ 电化学槽 · 铁-铜伏打原电池',
      badgeText: `${ELECTROCHEM_SYSTEMS.fe_cu_voltaic.voltageV}V · +${ELECTROCHEM_SYSTEMS.fe_cu_voltaic.maxKW}kW`,
      badgeColor: '#fb923c',
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: '负极 Fe + 正极 Cu + 硫酸 → 氢气 H₂↑ + 直流电',
      customMeta: ELECTROCHEM_SYSTEMS.fe_cu_voltaic.desc,
      customEq: ELECTROCHEM_SYSTEMS.fe_cu_voltaic.equation,
    },
    {
      id: 'iron_ore',
      category: 'mech',
      tagLabel: '⛏️ 自然资源 · 矿脉',
      time: MINER_TIME,
      inputs: {},
      output: 'iron_ore',
      note: `条件：铁矿脉（常温固态 ${ITEMS.iron_ore.formula}）`,
    },
    {
      id: 'copper_ore',
      category: 'mech',
      tagLabel: '⛏️ 自然资源 · 矿脉',
      time: MINER_TIME,
      inputs: {},
      output: 'copper_ore',
      note: `条件：铜矿脉（常温固态 ${ITEMS.copper_ore.formula}）`,
    },
    {
      id: 'coal',
      category: 'mech',
      tagLabel: '⛏️ 自然资源 · 矿脉',
      time: MINER_TIME,
      inputs: {},
      output: 'coal',
      note: `条件：煤矿脉（常温固态碳 ${ITEMS.coal.formula}）`,
    },
    {
      id: 'galena_ore',
      category: 'mech',
      tagLabel: '⛏️ 自然资源 · 矿脉',
      time: MINER_TIME,
      inputs: {},
      output: 'galena_ore',
      note: `条件：方铅矿脉（常温固态硫化铅 ${ITEMS.galena_ore.formula}，氧化炼铅副产 SO₂）`,
    },
    {
      id: 'fluid_water',
      category: 'mech',
      tagLabel: '💧 自然资源 · 水域',
      badgeText: `${wDef.defaultTemp}°C · ${PUMP_RATE_LS}L/s`,
      badgeColor: wDef.color,
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: `天然水域 → 液态${wDef.name} ${wDef.formula}(l)`,
      customMeta: `条件：水域采集 · 初始 ${wDef.defaultTemp}°C · ρ${wDef.density}g/cm³ · cp ${wDef.cp} J/(g·K)`,
      customEq: '自然液态水源（可汽化、冷凝、电解或作冷源）',
    },
    {
      id: 'fluid_o2',
      category: 'mech',
      tagLabel: '🌬️ 自然资源 · 大气',
      badgeText: `${o2Def.defaultTemp}°C · ${INTAKE_RATE_LS}SL/s`,
      badgeColor: o2Def.color,
      time: 1.0,
      inputs: {},
      output: null,
      customFormula: `环境大气 → ${o2Def.name} ${o2Def.formula}(g)`,
      customMeta: `条件：任意空地进气 · 初始 ${o2Def.defaultTemp}°C · cp ${o2Def.cp} J/(g·K)`,
      customEq: '自然氧化剂气源（支持燃烧与氧化冶炼）',
    },
  )

  // 3. Mechanical assembly derived directly from ASSEMBLER_RECIPES
  for (const rec of Object.values(ASSEMBLER_RECIPES)) {
    list.push({
      id: rec.id,
      category: 'mech',
      tagLabel: '🔩 机械装配 · 加工合成',
      isMechCraft: true,
      time: rec.time,
      inputs: rec.inputs,
      output: rec.id,
      note: '条件：固态零件机械加工（继承原料热容与余温）',
    })
  }
  return list
}

export function itemChipHtml(itemKey, count = null) {
  const def = ITEMS[itemKey]
  if (!def) return itemKey
  const sym = def.formula
    ? `<span style="color:#93a4c3;font-size:0.88em;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">(${def.formula})</span>`
    : ''
  const suffix = count && count > 1 ? ` ×${count}` : ''
  return `<span style="white-space:nowrap;"><span class="item-dot" style="background:${def.color};"></span>${def.name}${sym}${suffix}</span>`
}

function collectRawRequirements(itemKey, mult = 1, acc = {}) {
  const rec = getAllRecipes().find((r) => r.output === itemKey)
  if (!rec || Object.keys(rec.inputs).length === 0) {
    acc[itemKey] = (acc[itemKey] || 0) + mult
    return acc
  }
  for (const [k, cnt] of Object.entries(rec.inputs)) {
    collectRawRequirements(k, mult * cnt, acc)
  }
  return acc
}

function buildStepChainText(itemKey, visited = new Set()) {
  if (visited.has(itemKey)) return []
  visited.add(itemKey)
  const rec = getAllRecipes().find((r) => r.output === itemKey)
  if (!rec) return []
  const steps = []
  for (const dep of Object.keys(rec.inputs)) {
    steps.push(...buildStepChainText(dep, visited))
  }
  const inKeys = Object.keys(rec.inputs)
  const lhs = inKeys.length
    ? inKeys.map((k) => itemChipHtml(k, rec.inputs[k])).join(' + ')
    : `<span style="color:#93a4c3;">${rec.note}</span>`
  steps.push(
    `${lhs} → ${itemChipHtml(rec.output)} <span style="color:#93a4c3;">(${rec.tagLabel || ''})</span>`,
  )
  return steps
}

export function renderRecipesTab() {
  const all = getAllRecipes()
  const q = ui.recipeQuery.trim().toLowerCase()
  const filtered = all.filter((r) => {
    if (ui.recipeFilter !== 'all' && r.category !== ui.recipeFilter) return false
    if (!q) return true
    if (r.customFormula) {
      return `${r.customFormula} ${r.customMeta || ''} ${r.customEq || ''} ${r.tagLabel || ''}`
        .toLowerCase()
        .includes(q)
    }
    const outName = ITEMS[r.output].name.toLowerCase()
    const inNames = Object.keys(r.inputs)
      .map((k) => ITEMS[k].name.toLowerCase())
      .join(' ')
    const outFormula = (ITEMS[r.output].formula || '').toLowerCase()
    return (
      outName.includes(q) ||
      inNames.includes(q) ||
      outFormula.includes(q) ||
      (r.tagLabel || '').toLowerCase().includes(q) ||
      (r.note || '').toLowerCase().includes(q)
    )
  })

  const listEl = document.getElementById('dynamicRecipeList')
  if (filtered.length === 0) {
    listEl.innerHTML = `<div style="text-align:center;color:#93a4c3;font-size:12px;padding:18px 0;">未找到匹配的物理或化学规则</div>`
    return
  }

  listEl.innerHTML = filtered
    .map((r) => {
      const isExp = ui.expandedRecipeId === r.id
      if (r.customFormula) {
        const detailHtml = isExp
          ? `
              <div class="recipe-chain">
                <div class="chain-row"><span class="chain-label">触发条件:</span><span>${r.customMeta}</span></div>
                <div class="chain-row"><span class="chain-label">规律方程:</span><span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#e0f2fe;">${r.customEq}</span></div>
              </div>
            `
          : ''
        return `
              <div class="recipe-card ${isExp ? 'expanded' : ''}" data-rid="${r.id}">
                <div class="recipe-card-top">
                  <div class="recipe-left">
                    <div class="recipe-meta-row">
                      <span class="machine-tag">${r.tagLabel}</span>
                      <span>⏱ ${r.time}s</span>
                      <span>${isExp ? '▾ 收起' : '▸ 详情'}</span>
                    </div>
                    <div class="recipe-formula">${r.customFormula}</div>
                  </div>
                  <div class="recipe-val" style="color:${r.badgeColor || '#38bdf8'};font-size:11px;white-space:nowrap;">${r.badgeText || '规则'}</div>
                </div>
                ${detailHtml}
              </div>
            `
      }
      const outDef = ITEMS[r.output]
      const inKeys = Object.keys(r.inputs)
      const gasInSuffix = r.gasNeed
        ? ' + ' +
          Object.entries(r.gasNeed)
            .map(([gk, gv]) => `<span style="color:#a78bfa;">${FLUIDS[gk].formula} ${gv}SL</span>`)
            .join(' + ')
        : ''
      const gasOutSuffix = r.gasProd
        ? ' + ' +
          Object.entries(r.gasProd)
            .map(([gk, gv]) => `<span style="color:#94a3b8;">${FLUIDS[gk].formula} ${gv}SL</span>`)
            .join(' + ')
        : ''
      const formula = inKeys.length
        ? `${inKeys.map((k) => itemChipHtml(k, r.inputs[k])).join(' + ')}${gasInSuffix} → ${itemChipHtml(r.output)}${gasOutSuffix}`
        : `<span style="color:#93a4c3;">${r.note}</span> → ${itemChipHtml(r.output)}`

      let detailHtml = ''
      if (isExp) {
        const steps = buildStepChainText(r.output)
        const raws = collectRawRequirements(r.output)
        const rawTotalG = Object.entries(raws).reduce(
          (sum, [k, v]) => sum + v * ((ITEMS[k] && ITEMS[k].massG) || 0),
          0,
        )
        const inTotalG = Object.entries(r.inputs).reduce(
          (sum, [k, v]) => sum + v * ((ITEMS[k] && ITEMS[k].massG) || 0),
          0,
        )
        const rawStr = Object.entries(raws)
          .map(([k, v]) => itemChipHtml(k, v))
          .join(' + ')
        const usedIn = all
          .filter((other) => other.inputs[r.output])
          .map((other) => itemChipHtml(other.output))
        const yieldText =
          inTotalG > 0
            ? `投入 ${formatMass(inTotalG)} → 产出 ${formatMass(outDef.massG)}（收率 ${Math.round((outDef.massG / inTotalG) * 100)}%）`
            : `单次产出 ${formatMass(outDef.massG)}`
        detailHtml = `
              <div class="recipe-chain">
                <div class="chain-row"><span class="chain-label">物性参数:</span><span>质量 ${formatMass(outDef.massG)} · 体积 ${formatVolume(getItemVolumeCm3(r.output))} · 密度 ${outDef.density} g/cm³</span></div>
                ${(() => {
                  const rx = getReactionByOutput(r.output)
                  return rx
                    ? `<div class="chain-row"><span class="chain-label">反应方程:</span><span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#e0f2fe;">${rx.equation} <span style="color:#fbbf24;">(${rx.condition})</span></span></div>`
                    : ''
                })()}
                <div class="chain-row"><span class="chain-label">热学属性:</span><span>${outDef.sublimes ? `常压升华 ${outDef.sublimeC}°C` : outDef.decompC ? `高温热分解 ~${outDef.decompC}°C` : `熔点 ${outDef.meltC}°C · 沸点 ${outDef.boilC}°C`} · cp ${outDef.cp || 0.5} J/(g·K) · ${r.isThermal ? '出产温度随反应腔实时温度变化' : r.isMechCraft ? '继承入料余温 + 加工温升' : '常温 25°C (固态)'}</span></div>
                <div class="chain-row"><span class="chain-label">质量核算:</span><span>${yieldText}</span></div>
                <div class="chain-row"><span class="chain-label">原矿总计:</span><span>${rawStr} <span style="color:#34d399;">(共 ${formatMass(rawTotalG)})</span></span></div>
                <div class="chain-row"><span class="chain-label">生产步骤:</span><div style="display:flex;flex-direction:column;gap:3px;">${steps.map((st, idx) => `<div>${idx + 1}. ${st}</div>`).join('')}</div></div>
                <div class="chain-row"><span class="chain-label">后续用途:</span><span>${usedIn.length ? usedIn.join('、') : '终极产物（直接出售）'}</span></div>
              </div>
            `
      }

      return `
            <div class="recipe-card ${isExp ? 'expanded' : ''}" data-rid="${r.id}">
              <div class="recipe-card-top">
                <div class="recipe-left">
                  <div class="recipe-meta-row">
                    <span class="machine-tag">${r.tagLabel}</span>
                    <span>⏱ ${r.time}s</span>
                    <span style="color:#34d399;font-weight:700;">⚖️ ${formatMass(outDef.massG)}</span>
                    <span style="color:#a78bfa;font-weight:700;">🧊 ${formatVolume(getItemVolumeCm3(r.output))}</span>
                    <span>ρ${outDef.density}</span>
                    <span>${isExp ? '▾ 收起' : '▸ 合成链'}</span>
                  </div>
                  <div class="recipe-formula">${formula}</div>
                </div>
                <div class="recipe-val">$${outDef.value}</div>
              </div>
              ${detailHtml}
            </div>
          `
    })
    .join('')

  listEl.querySelectorAll('.recipe-card').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.dataset.rid
      ui.expandedRecipeId = ui.expandedRecipeId === id ? null : id
      renderRecipesTab()
    })
  })
}
