import { FLUIDS } from './fluids'
import { ITEMS } from './items'

export function getSubstanceInfo(key: string) {
  const item = ITEMS[key]
  if (item) return { name: item.name, color: item.color || '#fbbf24', phase: 'solid' }
  const fluid = FLUIDS[key]
  if (fluid) return { name: fluid.name, color: fluid.color || '#38bdf8', phase: fluid.kind }
  return { name: key, color: '#94a3b8', phase: 'other' }
}
