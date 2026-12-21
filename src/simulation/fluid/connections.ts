import { isPortClosed } from '@/buildings/ports'
import type { Building } from '@/core/types/building'
import { getPressureTier } from '@/simulation/fluid/properties'

export function canFluidConnect(
  ax: number,
  ay: number,
  a: Building,
  bx: number,
  by: number,
  b: Building,
  dirFromAToB: number,
) {
  // Rule 2: High-pressure and Low-pressure pipes/tanks CANNOT connect directly
  const tierA = getPressureTier(a.type)
  const tierB = getPressureTier(b.type)
  if (tierA && tierB && tierA !== tierB) return false
  const dirFromBToA = (dirFromAToB + 2) % 4
  if (isPortClosed(a, dirFromAToB) || isPortClosed(b, dirFromBToA)) return false
  if (a.type === 'valve' && dirFromAToB !== a.dir && dirFromAToB !== (a.dir + 2) % 4) return false
  if (b.type === 'valve' && dirFromBToA !== b.dir && dirFromBToA !== (b.dir + 2) % 4) return false
  return true
}
