import type { Fitting, Panel } from '@/core/types/space'

// Geometric capabilities only. No product keys or target compositions.
export const inserts: Partial<
  Record<Fitting, { porosity: number; pore: number; screen?: boolean; disperse?: boolean; raised?: boolean }>
> = {
  sieve: { porosity: 0.55, pore: 100, screen: true },
  riser: { porosity: 0.65, pore: 6000, disperse: true, raised: true },
  diffuser: { porosity: 0.3, pore: 1500, disperse: true },
  baffle: { porosity: 1, pore: 0 },
}
export function mesh(p: Pick<Panel, 'fitting' | 'pore' | 'porosity'>) {
  const form = inserts[p.fitting]
  if (!form) return
  return { ...form, pore: p.pore ?? form.pore, porosity: p.porosity ?? form.porosity }
}
export function validInsert(p: Pick<Panel, 'fitting' | 'pore' | 'porosity'>) {
  const a = mesh(p)
  if (!a) return p.pore === undefined && p.porosity === undefined
  return (
    a.porosity >= 0 &&
    a.porosity <= 1 &&
    (inserts[p.fitting]!.pore ? a.pore >= 1 && a.pore <= 10000 : a.pore === 0)
  )
}
// Viscous and inertial losses are independent of geometric obstruction.
// The calibrated reference is a 1 mm pore through one thickness unit.
export function permeability(p: Panel | undefined, viscosity: number, density: number) {
  if (!p) return 1
  const a = mesh(p)
  if (!a?.pore) return 1
  const d = 1000 / a.pore
  return 1 / (1 + p.thickness * (0.015 * viscosity * d * d + 0.1 * d * Math.sqrt(density)))
}
