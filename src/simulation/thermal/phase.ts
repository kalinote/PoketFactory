import { P_ATM_BAR } from '@/data/balance'
import type { PhaseRule } from '@/data/phase'
import { saturationPressure } from '@/data/fluids'
import { SUBSTANCES } from '@/data/substances'

// Changing the amount of vapour also moves the phase boundary. Stop at
// equilibrium instead of alternating between boiling and condensing each tick.
export function limitToEquilibrium(max: number, possible: (amount: number) => boolean) {
  if (max <= 0 || possible(max)) return Math.max(0, max)
  let lo = 0,
    hi = max
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2
    if (possible(mid)) lo = mid
    else hi = mid
  }
  return lo
}

// Inverse of the vapour-pressure curve used by the fluid property
// tables. The gas phase of a mixture contributes its partial pressure.
export function saturationBar(rule: PhaseRule, temp: number) {
  const s = SUBSTANCES[rule.id]
  return saturationPressure(s, temp)
}
export function phaseBoundary(rule: PhaseRule, absolute: number, temp: number) {
  const s = SUBSTANCES[rule.id]
  if (absolute < (s.triplePBar ?? 0)) return '低于三相点，暂停气液转换'
  if (s.critical && absolute >= s.critical.bar && temp >= s.critical.tempC) return '超临界区，保留原相'
  if (latentAt(rule, temp) <= 0) return '超出热容模型温区，保留原相'
  return ''
}

// Difference between vapour and liquid enthalpy at the contact temperature
// with a single reference point. The tabulated latent heat is at reference.
export function latentAt(rule: PhaseRule, temp: number) {
  return rule.vaporization + (rule.vaporCp - rule.liquidCp) * (temp - rule.reference)
}

// Open interface kinetics at sub-boiling temperatures. The coefficient is
// a game time scale, with a smooth mobility roll-off near zero vapour pressure.
export function surfaceRate(deficit: number, bubble: number) {
  return Math.max(0, Math.min(0.25, 0.12 * deficit)) * Math.min(1, (bubble / P_ATM_BAR) ** 3)
}
