import type { PhaseRule } from '@/data/phase'
import { P_ATM_BAR, GAS_R } from '@/data/balance'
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
  return P_ATM_BAR * Math.exp((s.dHvap / GAS_R) * (1 / s.boilK - 1 / Math.max(0.1, temp + 273.15)))
}
