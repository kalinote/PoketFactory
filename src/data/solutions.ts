// Solution stocks preserve the solvent and solute together across a pipe,
// a save and a return to the environment. Only the specified properties
// are inherited. In particular a solution cannot boil away as pure solvent.
export interface Solution {
  name: string
  formula: string
  solvent: string
  density: number
  color: string
  darkColor: string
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

export const SOLUTIONS: Readonly<Record<string, Solution>> = solutions
export type SolutionId = keyof typeof solutions
