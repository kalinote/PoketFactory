import { ITEMS } from '@/data/items'
import type { Amounts } from '@/core/types/material'
import { GUIDE_RECIPES, type GuideRecipe } from './recipeCatalog'

export type Branch = { key: string; amount: number; fluid: boolean; recipe?: GuideRecipe; inputs: Branch[] }
const products = new Map(GUIDE_RECIPES.filter((r) => r.output === r.id).map((r) => [r.output, r]))

/** Expand the default solid route. Gas/liquid inputs are supplied at the
 * machine boundary, so recycling and co-products are never silently netted. */
export function productionTree(recipe: GuideRecipe, count = 1) {
  const solids: Amounts = {},
    fluids: Amounts = {}
  function visit(key: string, amount: number, ancestors: Set<string>, fluid = false): Branch {
    const rec = fluid || ancestors.has(key) ? undefined : ancestors.size === 0 ? recipe : products.get(key)
    const inputs: Branch[] = []
    if (rec && rec.output !== null) {
      const path = new Set(ancestors).add(key)
      for (const [id, qty] of Object.entries(rec.inputs)) inputs.push(visit(id, amount * qty, path))
      for (const [id, qty] of Object.entries({ ...rec.rule?.liquidInputs, ...rec.gasNeed }))
        inputs.push(visit(id, amount * qty, path, true))
    }
    if (!inputs.length) {
      const totals = fluid ? fluids : solids
      totals[key] = (totals[key] ?? 0) + amount
    }
    return { key, amount, fluid, recipe: rec, inputs }
  }
  const root = recipe.output ? visit(recipe.output, count, new Set()) : null
  return { root, solids, fluids }
}
// Processes outside the chamber have no ProcessRule. Keep their links bidirectional.
const processFluids: Record<string, string[]> = {
  fluid_water: ['water'],
  fluid_o2: ['o2'],
  rxn_electrolysis: ['water', 'h2', 'o2'],
  rxn_co2_absorption: ['water', 'co2', 'carbonated_water'],
  rxn_distillation: ['water', 'steam', 'ch3oh', 'ch3oh_vapor'],
  rxn_water_cond: ['water', 'steam'],
  rxn_co2_liq: ['co2'],
  ec_h2_o2: ['h2', 'o2', 'water', 'h2so4'],
  ec_dmfc: ['ch3oh', 'o2', 'co2', 'water', 'h2so4'],
  ec_lead_acid: ['h2so4', 'water'],
  ec_fe_cu: ['h2so4', 'h2'],
}
const electrodes: Record<string, string[]> = {
  ec_lead_acid: ['lead_ingot', 'pbo2'],
  ec_fe_cu: ['iron_ingot', 'copper_ingot'],
}
export function relatedMaterials(rec: GuideRecipe) {
  const r = rec.rule
  const solids = new Set([
    ...Object.keys(rec.inputs),
    ...(r?.solidOutputs ?? []),
    ...(electrodes[rec.id] ?? []),
  ])
  if (rec.output) solids.add(rec.output)
  const fluids = new Set([
    ...Object.keys({ ...r?.gasInputs, ...r?.liquidInputs, ...r?.gasOutputs, ...r?.liquidOutputs }),
    ...(processFluids[rec.id] ?? []),
  ])
  return { solids, fluids }
}
const links = new Map(GUIDE_RECIPES.map((r) => [r, relatedMaterials(r)]))
export function recipesFor(key: string, fluid: boolean) {
  return GUIDE_RECIPES.filter((rec) => links.get(rec)?.[fluid ? 'fluids' : 'solids'].has(key))
}
const specials: Record<string, string> = {
  fluid_o2: '氧气采集',
  fluid_water: '抽取液态水',
  rxn_electrolysis: '水电解',
  rxn_co2_liq: '二氧化碳液化',
  rxn_thermal_exp: '气体膨胀发电',
  rxn_co2_absorption: '二氧化碳吸收与解吸',
  rxn_distillation: '水与甲醇蒸馏',
  rxn_water_cond: '蒸汽冷凝',
  rxn_gas_sep: '混合气分离',
}
export function recipeTitle(rec: GuideRecipe) {
  const title = specials[rec.id]
  if (title) return title
  if (rec.output && rec.output !== rec.id && rec.rule) return rec.rule.name
  if (rec.output !== null) return ITEMS[rec.output]?.name ?? rec.output
  return rec.rule?.name ?? rec.tagLabel.split(' · ').at(-1) ?? rec.id
}
