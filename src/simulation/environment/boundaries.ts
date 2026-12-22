import type { GameState, Parcel } from '@/core/types/game'
import { getObstacle, inBounds } from '@/world/grid'

// Natural sources are properties of open map layers, never of a fluid
// itself. A sealed vessel containing the same mixture has no such boundary.
export interface MediumBoundary {
  background: Parcel
  volume: number // L for water, SL for air per game tile
  refillC?: number // ambient tile temperature by default
  wind: boolean
  diffusion: number // fraction per neighbour per 0.2 s
  renewal: number // s^-1
  connected(game: GameState, x: number, y: number): boolean
}
const air: MediumBoundary = {
  background: { fractions: { o2: 0.21, n2: 0.79 }, excess: 0 },
  volume: 3600,
  wind: true,
  diffusion: 0.072,
  renewal: 0.17,
  connected: (_, x, y) => inBounds(x, y),
}
const water: MediumBoundary = {
  background: { fractions: { water: 1 }, excess: 0 },
  volume: 480,
  refillC: 20,
  wind: false,
  diffusion: 0.052,
  renewal: 0.055,
  connected: (g, x, y) => inBounds(x, y) && getObstacle(g, x, y) === 'water',
}
export function boundary(aqueous: boolean) {
  return aqueous ? water : air
}
