import { formatMass, formatVolume, getItemVolumeCm3 } from '@/buildings/items'
import type { Amounts } from '@/core/types/material'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { getReactionByOutput } from '@/data/reactions'
import { element } from '@/ui/dom'
import { ui } from '@/ui/state'

import { GUIDE_RECIPES } from './recipeCatalog'
export function itemChipHtml(itemKey: string, count: number | null = null) {
  const def = ITEMS[itemKey]
  if (!def) return itemKey
  const sym = def.formula
    ? `<span style="color:#93a4c3;font-size:0.88em;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">(${def.formula})</span>`
    : ''
  const suffix = count && count > 1 ? ` ×${count}` : ''
  return `<span style="white-space:nowrap;"><span class="item-dot" style="background:${def.color};"></span>${def.name}${sym}${suffix}</span>`
}

function collectRawRequirements(itemKey: string, mult = 1, acc: Amounts = {}): Amounts {
  const rec = GUIDE_RECIPES.find((r) => r.output === itemKey)
  if (!rec || Object.keys(rec.inputs).length === 0) {
    acc[itemKey] = (acc[itemKey] || 0) + mult
    return acc
  }
  for (const [k, cnt] of Object.entries(rec.inputs)) {
    collectRawRequirements(k, mult * cnt, acc)
  }
  return acc
}

function buildStepChainText(itemKey: string, visited = new Set<string>()): string[] {
  if (visited.has(itemKey)) return []
  visited.add(itemKey)
  const rec = GUIDE_RECIPES.find((r) => r.output === itemKey)
  if (!rec || rec.output === null) return []
  const steps: string[] = []
  for (const dep of Object.keys(rec.inputs)) {
    steps.push(...buildStepChainText(dep, visited))
  }
  const inKeys = Object.keys(rec.inputs)
  const lhs = inKeys.length
    ? inKeys.map((k) => itemChipHtml(k, rec.inputs[k])).join(' + ')
    : `<span style="color:#93a4c3;">${rec.note}</span>`
  steps.push(`${lhs} → ${itemChipHtml(itemKey)} <span style="color:#93a4c3;">(${rec.tagLabel || ''})</span>`)
  return steps
}

export function renderRecipesTab() {
  const all = GUIDE_RECIPES
  const q = ui.recipeQuery.trim().toLowerCase()
  const filtered = all.filter((r) => {
    if (ui.recipeFilter !== 'all' && r.category !== ui.recipeFilter) return false
    if (!q) return true
    if (r.output === null) {
      return `${r.customFormula} ${r.customMeta || ''} ${r.customEq || ''} ${r.tagLabel || ''}`
        .toLowerCase()
        .includes(q)
    }
    const out = ITEMS[r.output]
    if (!out) return false
    const outName = out.name.toLowerCase()
    const inNames = Object.keys(r.inputs)
      .map((k) => (ITEMS[k]?.name ?? k).toLowerCase())
      .join(' ')
    const outFormula = (out.formula || '').toLowerCase()
    return (
      outName.includes(q) ||
      inNames.includes(q) ||
      outFormula.includes(q) ||
      (r.tagLabel || '').toLowerCase().includes(q) ||
      (r.note || '').toLowerCase().includes(q)
    )
  })

  const listEl = element('dynamicRecipeList')
  if (filtered.length === 0) {
    listEl.innerHTML = `<div style="text-align:center;color:#93a4c3;font-size:12px;padding:18px 0;">未找到匹配的物理或化学规则</div>`
    return
  }

  listEl.innerHTML = filtered
    .map((r) => {
      const isExp = ui.expandedRecipeId === r.id
      if (r.output === null) {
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
      if (!outDef) return ''
      const inKeys = Object.keys(r.inputs)
      const gasInSuffix = r.gasNeed
        ? ' + ' +
          Object.entries(r.gasNeed)
            .map(([gk, gv]) => `<span style="color:#a78bfa;">${FLUIDS[gk]?.formula ?? gk} ${gv}SL</span>`)
            .join(' + ')
        : ''
      const gasOutSuffix = r.gasProd
        ? ' + ' +
          Object.entries(r.gasProd)
            .map(([gk, gv]) => `<span style="color:#94a3b8;">${FLUIDS[gk]?.formula ?? gk} ${gv}SL</span>`)
            .join(' + ')
        : ''
      const formula = inKeys.length
        ? `${inKeys.map((k) => itemChipHtml(k, r.inputs[k])).join(' + ')}${gasInSuffix} → ${itemChipHtml(r.output)}${gasOutSuffix}`
        : `<span style="color:#93a4c3;">${r.note}</span> → ${itemChipHtml(r.output)}`

      let detailHtml = ''
      if (isExp) {
        const steps = buildStepChainText(r.output)
        const raws = collectRawRequirements(r.output)
        const rawTotalG = Object.entries(raws).reduce((sum, [k, v]) => sum + v * (ITEMS[k]?.massG || 0), 0)
        const inTotalG = Object.entries(r.inputs).reduce((sum, [k, v]) => sum + v * (ITEMS[k]?.massG || 0), 0)
        const rawStr = Object.entries(raws)
          .map(([k, v]) => itemChipHtml(k, v))
          .join(' + ')
        const usedIn = all
          .filter((other) => other.inputs[r.output])
          .map((other) => (other.output === null ? other.tagLabel : itemChipHtml(other.output)))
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

  listEl.querySelectorAll<HTMLElement>('.recipe-card').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.dataset.rid
      if (!id) return
      ui.expandedRecipeId = ui.expandedRecipeId === id ? null : id
      renderRecipesTab()
    })
  })
}
