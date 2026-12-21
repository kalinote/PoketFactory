import { DIRECTIONS } from '@/core/directions'
import type { Building, PortFilters } from '@/core/types/building'
export function isPortClosed(b: Building, dir: number) {
  return !!(b && typeof b.closedMask === 'number' && dir >= 0 && (b.closedMask & (1 << dir)) !== 0)
}
export function rotatePortFiltersCW(pf: PortFilters | undefined) {
  if (!pf || typeof pf !== 'object') return {}
  const out: PortFilters = {}
  for (const d of DIRECTIONS) {
    if (Array.isArray(pf[d]) && pf[d].length > 0) {
      out[(d + 1) % 4] = [...pf[d]]
    }
  }
  return out
}
export function rotateMaskCW(mask: number) {
  let out = 0
  for (const d of DIRECTIONS) {
    if (mask & (1 << d)) out |= 1 << ((d + 1) % 4)
  }
  return out
}
