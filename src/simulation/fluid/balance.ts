import { dryCharge } from '@/data/bed'
import type { Amounts } from '@/core/types/material'
import type { Deposit } from '@/core/types/space'
import type { GameState } from '@/core/types/game'
import { FLUIDS, SOLUTIONS } from '@/data/fluids'
import { SUBSTANCES } from '@/data/substances'
import { fusionRules, liquidRules, vaporRules } from '@/data/phase'
import { readAir } from '../environment/air'
import { mixtureCapacity } from '../thermal/physics'
import { salts, solidStock } from './solids'

// The calibrated SL/L of a pair takes precedence over its tabulated gas
// density (notably for compressed refrigerants). Never add SL and L directly.
export function molesPerUnit(key: string) {
  const gas = vaporRules.get(key)
  const f = FLUIDS[gas?.liquid ?? key]
  const species = f && SUBSTANCES[f.substance]
  if (!f || !species) throw Error('无纯物质换算 ' + key)
  return (1000 * f.density) / species.molarMass / (gas?.slPerL ?? 1)
}

export function addMoles(result: Amounts, stock: Amounts, factor = 1, solid = false) {
  function add(key: string, n: number) {
    result[key] = (result[key] ?? 0) + n * factor
  }
  for (const [key, n] of Object.entries(stock)) {
    const bed = solid && dryCharge(key)
    if (bed) {
      add(bed.species, (n * bed.mol) / bed.units)
      continue
    }
    const solution = SOLUTIONS[key]
    if (!solution) {
      add(FLUIDS[key]!.substance, n * molesPerUnit(key))
      continue
    }
    const salt = salts.get(key)
    const gas = solution.absorption
    if (!solid)
      add(FLUIDS[solution.solvent]!.substance, n * (salt?.solventL ?? 1) * molesPerUnit(solution.solvent))
    if (salt) add(solution.solute ?? key, (1000 * n * salt.kg) / salt.molarMass)
    if (gas) add(FLUIDS[gas.gas]!.substance, n * gas.slPerL * molesPerUnit(gas.gas))
  }
  return result
}

export function vaporOffset(key: string) {
  const rule = vaporRules.get(key)
  return rule ? (rule.vaporization + (rule.liquidCp - rule.vaporCp) * rule.reference) / rule.slPerL : 0
}

// Zero datum: pure liquid at 0 °C. All contacts share these reference
// offsets; condensed and dissolved components are counted only once.
export function fluidEnthalpy(fluids: Amounts, temp: number) {
  let heat = mixtureCapacity(fluids) * temp
  for (const key in fluids) {
    const a = SOLUTIONS[key]?.absorption
    const offset = a ? a.slPerL * (vaporOffset(a.gas) - a.heat) : vaporOffset(key)
    heat += fluids[key]! * (offset - (salts.get(key)?.heat ?? 0))
  }
  return heat
}

export function depositEnthalpy(d: Deposit) {
  let heat = d.capacity * d.temp
  for (const [k, n] of Object.entries(d.amounts)) {
    const r = fusionRules.get(k)
    if (r) heat += n * ((mixtureCapacity({ [k]: 1 }) - r.solidCp) * r.meltC - r.fusion)
  }
  return heat
}

export function spatialBalance(g: GameState, ids: Iterable<number>) {
  const s = g.world.space,
    moles: Amounts = {}
  let heat = 0
  for (const id of ids) {
    const a = readAir(g, id)
    addMoles(moles, a.fractions, a.amountSL)
    heat += a.amountSL * fluidEnthalpy(a.fractions, a.temp)
    for (const l of s.liquids.get(id)?.layers ?? []) {
      addMoles(moles, l.fluids)
      heat += fluidEnthalpy(l.fluids, l.temp)
    }
    for (const a of s.grains.get(id) ?? []) {
      const stock = { [a.key]: a.amount / salts.get(a.key)!.solidRatio }
      addMoles(moles, stock, 1, true)
      heat += depositEnthalpy(solidStock(stock, a.temp))
    }
    const d = s.deposits.get(id)
    if (!d) continue
    heat += depositEnthalpy(d)
    addMoles(moles, d.amounts, 1, true)
  }
  return { moles, heat }
}

export function liquidActivity(fluids: Amounts) {
  let total = 0
  const moles: Amounts = {}
  for (const key in fluids) {
    const n = fluids[key]!
    const salt = salts.get(key)
    const solvent = SOLUTIONS[key]?.solvent ?? key
    const amount = n * (salt?.solventL ?? 1) * molesPerUnit(solvent)
    total += amount
    if (salt) total += (1000 * n * salt.kg) / salt.molarMass
    if (liquidRules.has(solvent)) moles[solvent] = (moles[solvent] ?? 0) + amount
  }
  if (total > 0) for (const key in moles) moles[key] = moles[key]! / total
  return moles
}
