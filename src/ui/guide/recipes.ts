import { equipment } from './pathways'
import { formatMass, formatVolume, getItemVolumeCm3 } from '@/buildings/items'
import { normalizeQuery, showBook, tokenIcon } from './library'
import { type Branch, relatedMaterials, productionTree, recipeTitle, recipesFor } from './tree'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { ui } from '@/ui/state'

import { GUIDE_RECIPES, type GuideRecipe } from './recipeCatalog'
export function itemChipHtml(itemKey: string, count: number | null = null) {
  const def = ITEMS[itemKey]
  if (!def) return itemKey
  const sym = def.formula
    ? `<span style="color:#93a4c3;font-size:0.88em;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">(${def.formula})</span>`
    : ''
  const suffix = count && count > 1 ? ` ×${count}` : ''
  return `<span style="white-space:nowrap;"><span class="item-dot" style="background:${def.color};"></span>${def.name}${sym}${suffix}</span>`
}

function materialLink(key: string, amount: number, fluid = false) {
  const def = fluid ? FLUIDS[key] : ITEMS[key]
  const qty = fluid ? `${amount} ${FLUIDS[key]?.kind === 'gas' ? 'SL' : 'L'}` : '×' + amount
  return `<button class="material-link" data-to-wiki="${fluid ? 'fl' : 'it'}_${key}">${tokenIcon(key, fluid)}${def?.name ?? key} <b>${qty}</b></button>`
}
function drawBranch(node: Branch): string {
  const { key, amount, recipe: r, fluid, inputs } = node
  const route = r && r.output !== null ? (r.isMechCraft ? '组装机' : r.isThermal ? '反应腔' : '采矿机') : ''
  const children = inputs.map(drawBranch).join('')
  const row = `<div class="tree-node">${materialLink(key, amount, fluid)}${route ? `<small>${route} · ${r?.time}s</small>` : ''}</div>`
  return `<li>${row}${children ? `<ul>${children}</ul>` : ''}</li>`
}

function renderPlan(rec: GuideRecipe, count: number) {
  const { root, solids, fluids } = productionTree(rec, count)
  if (!root) return ''
  const rawMass = Object.entries(solids).reduce((s, [id, n]) => s + n * (ITEMS[id]?.massG ?? 0), 0)
  const summary = [
    ...Object.entries(solids).map(([key, n]) => materialLink(key, n)),
    ...Object.entries(fluids).map(([key, n]) => materialLink(key, n, true)),
  ]
  return `<div class="batch-size"><strong>生产步骤</strong>${[1, 5, 10].map((n) => `<button data-batch="${n}" aria-pressed="${count === n}">${n} 件</button>`).join('')}</div>
 <ul class="recipe-tree">${drawBranch(root)}</ul>
 ${root.inputs.length ? `<h3>原料合计 <small>固体 ${formatMass(rawMass)}</small></h3><div class="material-list">${summary.join('')}</div><small>按图示路线计算，流体按供料量列出，未抵扣副产物。</small>` : ''}`
}

function recipeDetail(r: GuideRecipe) {
  if (r.output === null) {
    const materials = relatedMaterials(r)
    const links = [...materials.solids],
      fluids = [...materials.fluids]
    return `<div class="recipe-chain"><div class="equation">${r.customFormula}</div><h3>触发条件</h3>${r.customMeta.replace(/^触发条件：/, '')}<div class="equation">${r.customEq ?? ''}</div>
  <div class="link-strip">${links.map((id) => `<button data-to-wiki="it_${id}">${ITEMS[id]?.name ?? id} ›</button>`).join('')}${fluids.map((id) => `<button data-to-wiki="fl_${id}">${FLUIDS[id]?.name ?? id} ›</button>`).join('')}</div></div>`
  }
  const out = ITEMS[r.output]
  if (!out) return ''
  const byproducts = [
    ...(r.rule?.solidOutputs ?? []).filter((key) => key !== r.output).map((id) => materialLink(id, 1)),
    ...Object.entries({ ...r.rule?.liquidOutputs, ...r.gasProd }).map(([key, n]) =>
      materialLink(key, n, true),
    ),
  ]
  const more = recipesFor(r.output, false).filter((other) => other !== r)
  const phase = out.sublimes
    ? `升华 ${out.sublimeC}°C`
    : out.decompC
      ? `热分解 ${out.decompC}°C`
      : `熔点 ${out.meltC}°C · 沸点 ${out.boilC}°C`
  return `<div class="recipe-chain">
 <p class="process-note">${r.rule ? r.rule.name + ' · ' : ''}${r.note.replace(/^条件：/, '')} · 每件 $${out.value}</p>
 <div id="batchPlan">${renderPlan(r, 1)}</div>
 ${byproducts.length ? `<h3>单次副产物</h3><div class="material-list">${byproducts.join('')}</div>` : ''}
 ${r.rule ? `<div class="equation">${r.rule.equation}</div>` : ''}
 <details class="property-fold"><summary>物性与质量</summary>单件 ${formatMass(out.massG)} · ${formatVolume(getItemVolumeCm3(r.output))} · 密度 ${out.density} g/cm³<br>${phase} · 比热 ${+out.cp.toFixed(4)} J/(g·K)</details>
 ${more.length ? `<h3>其他路线与用途</h3><div class="link-strip">${more.map((rec) => `<button data-to-recipe="${rec.id}">${recipeTitle(rec)} ›</button>`).join('')}</div>` : ''}
 </div>`
}
export function renderRecipesTab() {
  const q = normalizeQuery(ui.recipeQuery)
  const all = GUIDE_RECIPES.filter((r) => {
    if (ui.recipeFilter !== 'all' && ui.recipeFilter !== r.category) return false
    if (!q) return true
    const desc = r.output !== null ? r.note : r.customFormula + ' ' + r.customMeta + ' ' + r.customEq
    const related = relatedMaterials(r)
    const materials = [...related.solids]
      .map((key) => [ITEMS[key]?.name, ITEMS[key]?.formula].join(' '))
      .join(' ')
    const flows = [...related.fluids]
      .map((key) => [FLUIDS[key]?.name, FLUIDS[key]?.formula].join(' '))
      .join(' ')
    return normalizeQuery(
      [recipeTitle(r), r.rule?.name, r.rule?.equation, materials, flows, r.tagLabel, desc].join(' '),
    ).includes(q)
  }).sort((a, b) => Number(!a.output) - Number(!b.output))
  const entries = all.map((r) => ({
    id: r.id,
    name: recipeTitle(r),
    icon: r.output
      ? tokenIcon(r.output)
      : `<b>${r.category === 'electro' ? '±' : r.category === 'phase' ? '⇄' : r.category === 'exothermic' ? '+Δ' : 'Δ'}</b>`,
    meta: `${r.tagLabel} · ${r.output === null && r.badgeText ? r.badgeText : r.time + 's'}`,
    detail: () => recipeDetail(r) + equipment(r),
  }))
  showBook('recipe', entries, ui.expandedRecipeId, (id) => {
    ui.expandedRecipeId = id
    renderRecipesTab()
  })
  const rec = all.find((r) => r.id === ui.expandedRecipeId) ?? all[0]
  const plan = document.getElementById('batchPlan')
  if (plan && rec)
    plan.onclick = (e) => {
      if (!(e.target instanceof Element)) return
      const n = e.target.closest<HTMLButtonElement>('[data-batch]')?.dataset.batch
      if (n) plan.innerHTML = renderPlan(rec, Number(n))
    }
}
