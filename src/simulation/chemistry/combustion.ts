import { resolveSubstanceId, SUBSTANCES } from '@/data/substances'
import type { Fuel } from '@/data/species'
import type { Amounts } from '@/core/types/material'

export function fuelFor(key: string | undefined | null) {
  const id = key && resolveSubstanceId(key)
  return id ? SUBSTANCES[id].fuel : undefined
}

// Burn one loaded item. Both devices count down wall-clock seconds at
// their own airflow. No reaction means no electrical output or exhaust.
export function burnFuel(fuel: Fuel, airflow: number, remaining: number, dt: number) {
  const duration = fuel.burnTime / airflow
  const seconds = Math.max(0, Math.min(dt, remaining, duration))
  const fraction = seconds / duration
  const gases: Amounts = {}
  for (const [key, n] of Object.entries(fuel.flueSL)) gases[key] = n * fraction
  return { seconds, gases, energy: fuel.releaseKJ * fraction, remaining: Math.max(0, remaining - seconds) }
}
