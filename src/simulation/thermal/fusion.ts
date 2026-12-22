import type { Amounts } from '@/core/types/material'
import { PHASE_RULES, type PhaseRule } from '@/data/phase'
import { resolveSubstanceId } from '@/data/substances'

const bySubstance = new Map<string, PhaseRule>(PHASE_RULES.map((rule) => [rule.id, rule]))

// A mould preserves volume fractions. Pouring and remelting the same
// casting must use the same quantities and the same latent heat.
export function fusionCharge(comp: Amounts, litres: number) {
  const parts: { rule: PhaseRule; volume: number }[] = []
  let heat = 0
  for (const [key, share] of Object.entries(comp)) {
    if (!(share > 0)) continue
    const rule = bySubstance.get(resolveSubstanceId(key) ?? '')
    if (!rule) return null
    const volume = litres * share
    heat += volume * rule.fusion
    parts.push({ rule, volume })
  }
  return heat > 0 ? { heat, parts } : null
}

// Signed heat flows from the charge into a second thermal mass. The phase
// boundary holds while both phases are present. On reheating, the same
// contact can melt the solid fraction before sensible heating resumes.
export function phaseContact(
  temp: number,
  capacity: number,
  fraction: number,
  melt: number,
  latent: number,
  wallTemp: number,
  wallCapacity: number,
  conductance: number,
  dt: number,
) {
  if (!(dt > 0 && capacity > 0 && wallCapacity > 0 && latent > 0))
    return { temp, fraction, wallTemp, heat: 0 }
  const initial = fraction * latent
  const stored = initial + (melt - temp) * capacity
  const frozen = Math.min(latent, Math.max(0, stored))
  const sensible = stored - frozen
  const exchange = (melt - wallTemp) * wallCapacity * -Math.expm1((-conductance * dt) / wallCapacity)
  const q = sensible === 0 ? Math.min(latent - frozen, Math.max(-frozen, exchange)) : 0
  const final = Math.min(latent, Math.max(0, frozen + q))
  return {
    temp: melt - sensible / capacity,
    fraction: final / latent,
    wallTemp: wallTemp + q / wallCapacity,
    heat: final - initial,
  }
}
