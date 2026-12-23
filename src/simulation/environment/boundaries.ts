import type { GameState, Parcel } from '@/core/types/game'
import { getObstacle, inBounds } from '@/world/grid'

// Natural sources are properties of open map layers, never of a fluid
// itself. A sealed vessel containing the same mixture has no such boundary.
export interface MediumBoundary {
  background: Parcel
  volume: number // litres per water tile
  refillC?: number // ambient tile temperature by default
  diffusion: number // fraction per neighbour per 0.2 s
  renewal: number // s^-1
  connected(game: GameState, x: number, y: number): boolean
}
export const lake: MediumBoundary = {
  background: { fractions: { water: 1 }, excess: 0 },
  volume: 480,
  refillC: 20,
  diffusion: 0.052,
  renewal: 0.055,
  connected: (g, x, y) => inBounds(x, y) && getObstacle(g, x, y) === 'water',
}
