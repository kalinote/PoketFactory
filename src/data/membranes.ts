// Relative permeance is a gas/material property, not a product recipe.
export const films = {
  polymer: '聚合物膜',
  sieve: '分子筛膜',
  plain: '等渗透膜',
} as const
export type Film = keyof typeof films
export const moduleLimits = {
  holdup: 160, // SL on each side
  feed: 720, // SL/s
  conductance: 350, // SL/s per bar
  permeability: 24, // SL/s per bar per unit area at 25 °C
  maxArea: 4,
}
