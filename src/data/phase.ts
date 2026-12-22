import { FLUIDS, PHASE_PAIRS } from './fluids'
import { SUBSTANCES } from './substances'
import { WATER_HEAT_PER_L } from './reactions'

// Preserve the game's energy scale and the original water/steam conversion.
// Each transition uses the same latent heat and volume ratio in both directions.
const energyScale = (WATER_HEAT_PER_L * SUBSTANCES.h2o.molarMass) / SUBSTANCES.h2o.dHvap
export const PHASE_RULES = PHASE_PAIRS.map((pair) => {
  const s = SUBSTANCES[pair.id]
  const density = FLUIDS[pair.liquid].density
  const scale = (energyScale * density) / s.molarMass
  return {
    ...pair,
    name: s.name,
    fusion: s.dHfus * scale,
    vaporization: s.dHvap * scale,
  }
})

export type PhaseRule = (typeof PHASE_RULES)[number]
export const liquidRules = new Map<string, PhaseRule>()
export const vaporRules = new Map<string, PhaseRule>()
for (const r of PHASE_RULES) {
  liquidRules.set(r.liquid, r)
  vaporRules.set(r.gas, r)
}
