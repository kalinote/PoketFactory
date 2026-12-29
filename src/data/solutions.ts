import { SUBSTANCES, type DissolvedId } from './species'
// Solution stocks preserve the solvent and solute together across a pipe,
// a save and a return to the environment. Only the specified properties
// are inherited. In particular a solution cannot boil away as pure solvent.
export interface Solution {
  name: string
  formula: string
  solvent: string
  solute?: string
  density: number
  color: string
  darkColor: string
  /** One L of nominal stock carries solventL of solvent and the remaining
   * volume as solute. Limit in kg solute / kg solvent at each temperature (°C). */
  precipitation?: {
    /** Crystal diameters (µm) and shares by mass, from fine to coarse. */
    particles?: readonly (readonly [number, number])[]
    solventL: number
    molarMass: number
    solubility: readonly (readonly [number, number])[]
    heat: number
  }
  absorption?: {
    gas: string
    slPerL: number
    affinity: number
    tempScale: number
    rate: number
    heat: number
  }
}
const solutions = {
  feso4: {
    name: '硫酸亚铁溶液',
    formula: 'FeSO₄(aq)',
    solvent: 'water',
    density: 1.15,
    // The legacy electrolyte process exchanges equal volumes. Preserve its
    // 1 L feed unit: 0.9 kg solvent + 0.25 kg salt in a nominal litre.
    precipitation: {
      solventL: 0.9,
      particles: [
        [40, 0.35],
        [240, 0.65],
      ],
      molarMass: 151.91,
      solubility: [
        [0, 0.15],
        [25, 0.25 / 0.9],
        [100, 0.25 / 0.9],
      ],
      heat: 0,
    },
    color: '#87c6a5',
    darkColor: '#38775c',
  },
  carbonated_water: {
    name: '富碳水溶液',
    formula: 'CO₂(aq)',
    solvent: 'water',
    density: 1.007,
    color: '#22d3aa',
    darkColor: '#0f766e',
    absorption: { gas: 'co2', slPerL: 4, affinity: 0.8, tempScale: 26, rate: 0.18, heat: 12 },
  },
} satisfies Record<string, Solution>

const all: Record<string, Solution> = Object.assign(Object.create(null), solutions)
for (const [id, s] of Object.entries(SUBSTANCES)) {
  if (!s.dissolved) continue
  const { key, ...properties } = s.dissolved
  if (Object.hasOwn(all, key)) throw Error('溶液编号冲突 ' + key)
  all[key] = { ...properties, solute: id }
}
export const SOLUTIONS: Readonly<Record<string, Solution>> = all
export type SolutionId = keyof typeof solutions | DissolvedId
