import { dryCharge } from '@/data/bed'
import type { Amounts } from '@/core/types/material'
import type { Deposit } from '@/core/types/space'
import { FLUIDS, SOLUTIONS } from '@/data/fluids'
import { SUBSTANCES } from '@/data/species'
import { fusionRules } from '@/data/phase'
import { mixtureCapacity } from '../thermal/physics'

// Dry salt is stored in equivalent litres of the legacy loaded solution.
// Each such litre also needs solventL of solvent to become mobile again.
export const salts = new Map(
  Object.entries(SOLUTIONS)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap(([key, s]) => {
      const p = s.precipitation
      if (!p) return []
      const solvent = FLUIDS[s.solvent]!
      const crystal = s.solute ? SUBSTANCES[s.solute] : undefined
      const kg = s.density - p.solventL * solvent.density
      // Historical electrolyte stock has no independent solid data.
      // For new solutes the crystal can expand or contract on precipitation.
      const solidRatio = crystal ? kg / crystal.density.solid : 1 - p.solventL
      const delta = solidRatio - (1 - p.solventL)
      return [
        [
          key,
          {
            ...p,
            key,
            solvent: s.solvent,
            conductivity: crystal ? 60 * crystal.solidProps.conductivity : solvent.conductivity,
            kg,
            solidRatio,
            expansion: Math.abs(delta) < 1e-12 ? 0 : delta,
            solidCp: crystal
              ? (150 * kg * crystal.cp.solid) / crystal.molarMass
              : mixtureCapacity({ [key]: 1 }) - mixtureCapacity({ [s.solvent]: p.solventL }),
          },
        ] as const,
      ]
    }),
)

export function solidStock(amounts: Amounts, temp: number): Deposit {
  let liters = 0,
    capacity = 0,
    conductivity = 0
  for (const [k, v] of Object.entries(amounts)) {
    const rule = fusionRules.get(k) ?? salts.get(k) ?? dryCharge(k)
    if (!rule || !Number.isFinite(v) || !(v > 0)) throw Error('未登记的固体或数量无效 ' + k)
    liters += rule.solidRatio * v
    conductivity += rule.conductivity * rule.solidRatio * v
    capacity += rule.solidCp * v
  }
  if (!(capacity > 0 && liters > 0 && Number.isFinite(liters) && Number.isFinite(capacity)))
    throw Error('沉积物无效')
  return { amounts, temp, liters, capacity, conductivity: conductivity / liters }
}

// Existing single-tile vessels reserve one L for each frozen liquid
// equivalent. Dry salt occupies its measured crystal volume.
export function retainedVolume(amounts: Amounts | undefined) {
  let n = 0
  if (amounts) for (const k in amounts) n += (salts.get(k)?.solidRatio ?? 1) * amounts[k]!
  return n
}

export function retainedHeat(amounts: Amounts | undefined) {
  if (!amounts) return 0
  let c = mixtureCapacity(amounts)
  for (const k in amounts) {
    const salt = salts.get(k)
    if (salt) c -= mixtureCapacity({ [salt.solvent]: salt.solventL * amounts[k]! })
  }
  return c
}
