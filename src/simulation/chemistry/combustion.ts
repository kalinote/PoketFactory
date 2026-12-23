import { resolveSubstanceId, SUBSTANCES } from '@/data/substances'
import type { Fuel } from '@/data/species'
import type { Amounts } from '@/core/types/material'

export function fuelFor(key: string | undefined | null) {
  const id = key && resolveSubstanceId(key)
  return id ? SUBSTANCES[id].fuel : undefined
}

// The local draft determines how quickly a loaded item burns.
export function burnFuel(fuel: Fuel, airflow: number, remaining: number, dt: number) {
  const duration = fuel.burnTime / airflow
  const seconds = Math.max(0, Math.min(dt, remaining, duration))
  const fraction = seconds / duration
  const gases: Amounts = {}
  for (const [key, n] of Object.entries(fuel.flueSL)) gases[key] = n * fraction
  return { seconds, gases, energy: fuel.releaseKJ * fraction, remaining: Math.max(0, remaining - seconds) }
}
