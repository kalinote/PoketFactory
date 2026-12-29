import { ITEMS } from './items'
import { dryCharge } from '@/data/bed'
import { FLUIDS, PHASE_PAIRS, SOLUTIONS } from './fluids'
import { SUBSTANCES } from './substances'
export const WATER_HEAT_PER_L = 64000

// Preserve the game's energy scale and the original water/steam conversion.
// Each transition uses the same latent heat and volume ratio in both directions.
// Fixed calibration, independent of later edits to any single substance.
const energyScale = (WATER_HEAT_PER_L * 18.015) / 40650
export const fusionRules = new Map(
  Object.entries(SUBSTANCES).flatMap(([id, s]) => {
    if (!s.liquid) return []
    const density = s.density.liquid
    return [
      [
        s.liquid.key,
        {
          id,
          liquid: s.liquid.key,
          name: s.name,
          solidName: s.solidName ?? '固态' + s.name,
          // Solid coefficients in the legacy construction table are relative.
          // Normalize 0.01 to the reference wet contact at 0.6 W/(m K).
          conductivity: 60 * s.solidProps.conductivity,
          fusion: (s.dHfus * energyScale * density) / s.molarMass,
          solidRatio: density / s.density.solid,
          solidCp: (150 * density * s.cp.solid) / s.molarMass,
          meltC: s.meltK - 273.15,
        },
      ] as const,
    ]
  }),
)
export const PHASE_RULES = [...PHASE_PAIRS]
  .sort((a, b) => (a.liquid < b.liquid ? -1 : a.liquid > b.liquid ? 1 : 0))
  .map((pair) => {
    const s = SUBSTANCES[pair.id]
    const density = FLUIDS[pair.liquid].density
    const scale = (energyScale * density) / s.molarMass
    return {
      ...pair,
      name: s.name,
      fusion: fusionRules.get(pair.liquid)!.fusion,
      vaporization: s.dHvap * scale,
      liquidCp: 150 * density * FLUIDS[pair.liquid].cp,
      vaporCp: 150 * FLUIDS[pair.gas].density * FLUIDS[pair.gas].cp * pair.slPerL,
      // For a substance which sublimes at 1 bar the normal boiling point
      // is outside its liquid domain. Use the end of the coexistence curve.
      reference: s.tripleCurve && s.critical ? s.critical.tempC : s.boilK - 273.15,
    }
  })

export type PhaseRule = (typeof PHASE_RULES)[number]
export const liquidRules = new Map<string, PhaseRule>()
export const vaporRules = new Map<string, PhaseRule>()
for (const r of PHASE_RULES) {
  liquidRules.set(r.liquid, r)
  vaporRules.set(r.gas, r)
}

export function solidName(key: string) {
  const c = dryCharge(key)
  if (c) return ITEMS[c.item].name
  const pure = fusionRules.get(key)
  if (pure) return pure.solidName
  const id = SOLUTIONS[key]?.solute
  const solute = id ? SUBSTANCES[id] : undefined
  return solute?.solidName ?? (solute?.name ?? FLUIDS[key]!.formula.replace('(aq)', '')) + ' · 结晶'
}
export function solidColor(key: string) {
  const c = dryCharge(key)
  if (c) return ITEMS[c.item].color
  const id = fusionRules.get(key)?.id ?? SOLUTIONS[key]?.solute
  return id ? SUBSTANCES[id]!.color.solid : FLUIDS[key]!.color
}
