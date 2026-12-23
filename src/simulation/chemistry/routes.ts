import type { Amounts } from '@/core/types/material'
import type { Reaction, ProcessRule } from '@/data/reactions'
import { P_ATM_BAR } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { isItemId } from '@/data/items'

// Plain values. Neither a building type nor the world grid is available here.
export interface ReactionState {
  gas: Amounts
  liquid: Amounts
  solids: Amounts
  temp: number
  pressure: number
  partial: Amounts
  catalyst: number
  surface: boolean
  area: number
}

function total(m: Amounts) {
  let n = 0
  for (const key in m) n += m[key] ?? 0
  return n
}

// Evaluate Q halfway through a proposed batch. Both directions then see
// the very same state and cannot alternate at the boundary. Orders are
// chemical exponents, independent of game volume units (SL vs L).
export function drivingForce(state: ReactionState, rule: Reaction) {
  const model = rule.equilibrium
  if (!model) return 1
  let logQ = 0
  const term = (
    orders: Amounts | undefined,
    stock: Amounts,
    inputs?: Amounts | null,
    outputs?: Amounts | null,
    scale = 1,
  ) => {
    if (!orders) return
    const size = total(stock) + (total(outputs ?? {}) - total(inputs ?? {})) * 0.5
    for (const [k, order] of Object.entries(orders)) {
      const midpoint = (stock[k] ?? 0) + ((outputs?.[k] ?? 0) - (inputs?.[k] ?? 0)) * 0.5
      logQ += order * Math.log(Math.max(1e-12, (midpoint / Math.max(size, 1e-12)) * scale))
    }
  }
  term(model.gas, state.gas, rule.gasInputs, rule.gasOutputs, Math.max(0.05, state.pressure + P_ATM_BAR))
  term(model.liquid, state.liquid, rule.liquidInputs, rule.liquidOutputs)
  const logK = model.logK + model.slope * (1 / Math.max(1, state.temp + 273.15) - 1 / model.referenceK)
  const force = Math.tanh((logK - logQ) / 2)
  return Math.abs(force) <= model.band ? 0 : force
}

function contains(stock: Amounts, required?: Amounts | null) {
  if (required) for (const k in required) if ((stock[k] ?? 0) < (required[k] ?? 0)) return false
  return true
}

function hasCharge(state: ReactionState, r: Reaction, fractionalGas: boolean) {
  if (
    !contains(state.solids, r.solidInputs) ||
    (fractionalGas
      ? Object.keys(r.gasInputs ?? {}).some((k) => (state.gas[k] ?? 0) <= 0)
      : !contains(state.gas, r.gasInputs)) ||
    !contains(state.liquid, r.liquidInputs)
  )
    return false
  if (r.maxGasIn) for (const k in r.maxGasIn) if ((state.gas[k] ?? 0) >= (r.maxGasIn[k] ?? 0)) return false
  return true
}

function hasContact(state: ReactionState, r: Reaction) {
  if (r.contact && ((state.liquid[r.contact.medium] ?? 0) < r.contact.minL || state.area < r.contact.minArea))
    return false
  return state.area > 0
}

// Each rule has one required anchor. No scans of the full recipe list in
// empty vessels, and no duplicated candidate for multi-reagent reactions.
export function indexRules(rules: readonly ProcessRule[]) {
  const index = new Map<string, ProcessRule[]>()
  const ids = new Set<string>()
  for (const rule of rules) {
    if (
      !rule.id ||
      ids.has(rule.id) ||
      !(rule.duration > 0) ||
      ![rule.duration, rule.minTempC, rule.heatPerBatch, rule.minPressBar ?? 0].every(Number.isFinite)
    )
      throw new Error('反应数据无效 ' + rule.id)
    ids.add(rule.id)
    if ((rule.primaryOutput && !isItemId(rule.primaryOutput)) || rule.solidOutputs?.some((k) => !isItemId(k)))
      throw new Error('反应产物无效 ' + rule.id)
    for (const kind of ['liquid', 'gas', 'solid'] as const) {
      const inputs = rule[`${kind}Inputs`]
      const outputs = kind === 'solid' ? null : rule[`${kind}Outputs`]
      for (const map of [inputs, outputs])
        if (map)
          for (const [k, n] of Object.entries(map)) {
            if (
              !(n > 0 && Number.isFinite(n)) ||
              (kind === 'solid' ? !isItemId(k) || !Number.isInteger(n) : FLUIDS[k]?.kind !== kind)
            )
              throw new Error('反应组分或相态无效 ' + rule.id + ' ' + k)
          }
    }
    const { contact, surface, equilibrium } = rule
    if (
      contact &&
      (FLUIDS[contact.medium]?.kind !== 'liquid' ||
        ![contact.minL, contact.minArea].every((n) => Number.isFinite(n) && n >= 0))
    )
      throw new Error('反应介质或接触面无效 ' + rule.id)
    if (
      surface &&
      (!rule.solidInputs?.[surface.solid] ||
        !rule.gasInputs?.[surface.gas] ||
        !(surface.halfPressure > 0 && Number.isFinite(surface.halfPressure)))
    )
      throw new Error('反应表面无效 ' + rule.id)
    if (equilibrium) {
      if (
        !(equilibrium.referenceK > 0 && equilibrium.band >= 0 && equilibrium.band < 1) ||
        ![equilibrium.referenceK, equilibrium.logK, equilibrium.slope].every(Number.isFinite)
      )
        throw new Error('平衡参数无效 ' + rule.id)
      for (const kind of ['liquid', 'gas'] as const) {
        for (const [key, order] of Object.entries(equilibrium[kind] ?? {})) {
          if (
            !Number.isFinite(order) ||
            FLUIDS[key]?.kind !== kind ||
            !(rule[`${kind}Inputs`]?.[key] || rule[`${kind}Outputs`]?.[key])
          )
            throw new Error('平衡组分无效 ' + rule.id + ' ' + key)
        }
      }
    }
    const anchor =
      Object.keys(rule.solidInputs ?? {})[0] ??
      Object.keys(rule.liquidInputs ?? {})[0] ??
      Object.keys(rule.gasInputs ?? {})[0]
    if (!anchor) throw new Error('反应缺少投入 ' + rule.id)
    index.set(anchor, [...(index.get(anchor) ?? []), rule])
  }
  return index
}

export function rankRoutes(
  state: ReactionState,
  index: ReadonlyMap<string, readonly ProcessRule[]>,
  fractionalGas = false,
) {
  const routes: { rule: ProcessRule; score: number }[] = []
  let blocked: ProcessRule | undefined, contact: ProcessRule | undefined
  function visit(stock: Amounts, kind: 'solidInputs' | 'liquidInputs' | 'gasInputs') {
    for (const key in stock) {
      if (!stock[key]) continue
      const candidates = index.get(key)
      if (!candidates) continue
      for (const rule of candidates) {
        // An item ID can also be the ID of its liquid inventory. Only
        // the phase that supplied the anchor can nominate this rule.
        if (!rule[kind]?.[key]) continue
        if (rule.useBoilPoint || (state.surface && rule.surface) || !hasCharge(state, rule, fractionalGas))
          continue
        if (!hasContact(state, rule)) {
          if (!contact || rule.id < contact.id) contact = rule
          continue
        }
        const force = drivingForce(state, rule)
        if (force <= 0) {
          if (!blocked || rule.id < blocked.id) blocked = rule
          continue
        }
        let score = ((rule.isPhysical ? 0.3 : 1) * force) / rule.duration
        if (rule.gasInputs) {
          let limiting = Infinity
          for (const [k, n] of Object.entries(rule.gasInputs)) {
            const p = state.partial[k] ?? 0
            limiting = Math.min(limiting, ((state.gas[k] ?? 0) / n) * (1 + p / (1 + p)))
          }
          score *= Math.sqrt(limiting)
        }
        if (rule.surface)
          score *= surfacePreference(rule, state.gas, state.solids[rule.surface.solid] ?? 0, state.temp)
        if (rule.catalytic) score *= state.catalyst
        if (score > 0) routes.push({ rule, score })
      }
    }
  }
  visit(state.solids, 'solidInputs')
  visit(state.liquid, 'liquidInputs')
  visit(state.gas, 'gasInputs')
  routes.sort((a, b) => b.score - a.score || a.rule.id.localeCompare(b.rule.id))
  return { rules: routes.map((r) => r.rule), blocked, contact }
}

export function surfacePreference(rule: Reaction, gas: Amounts, stock: number, temp: number) {
  const surface = rule.surface
  const branch = surface?.branch
  if (!surface || !branch) return 1
  const availability = (gas[surface.gas] ?? 0) / (branch.reference * Math.max(1e-12, stock))
  const rich = temp < branch.splitTemp ? 1 : Math.min(1, availability ** branch.power)
  return branch.excess ? rich : 1 - rich
}
