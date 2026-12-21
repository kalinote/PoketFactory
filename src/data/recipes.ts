interface AssemblyRecipe {
  id: string
  name: string
  inputs: Record<string, number>
  time: number
}
export const ASSEMBLER_RECIPES: Readonly<
  Record<string, AssemblyRecipe> & Record<'circuit' | 'core' | 'gear', AssemblyRecipe>
> = {
  circuit: { id: 'circuit', name: '电路板', inputs: { iron_ingot: 1, copper_ingot: 1 }, time: 2.0 },
  gear: { id: 'gear', name: '齿轮组', inputs: { iron_ingot: 2 }, time: 1.7 },
  core: { id: 'core', name: '智能核心', inputs: { circuit: 1, gear: 1 }, time: 2.6 },
}

export const BASE_ORDERS = [
  { item: 'iron_ore', target: 10, reward: 60 },
  { item: 'copper_ingot', target: 10, reward: 150 },
  { item: 'iron_ingot', target: 10, reward: 240 },
  { item: 'gear', target: 10, reward: 320 },
  { item: 'circuit', target: 12, reward: 480 },
  { item: 'core', target: 6, reward: 950 },
]

// Hub fluid delivery coin value (gas: per 1000 SL, liquid: per 10 L)
export const FLUID_HUB_VALUE: Record<string, number> = {
  h2: 18,
  co: 14,
  o2: 12,
  so2: 10,
  steam: 6,
  co2: 3,
  water: 2,
  h2so4: 28,
  ch3oh: 36,
  molten_iron: 22,
  molten_copper: 26,
  molten_feo: 14,
  molten_lead: 20,
}
