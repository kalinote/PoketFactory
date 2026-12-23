import type { getChamberStats } from '@/buildings/chambers'
import type { Chamber, ChamberTile, Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'

export interface ChamberStep extends Position {
  game: GameState
  dt: number
  b: Chamber
  isFurnace: boolean
  pFactor: number
  targetT: number
  cStats: ReturnType<typeof getChamberStats>
  chamberTiles: (Position & { obj: ChamberTile })[]
}

export interface GasPort {
  obj: ChamberTile
  d: number
  gx: number
  gy: number
  filter: string[]
}
export interface GasOutlets {
  openGasPushPorts: GasPort[]
  claimedFluidsAll: Set<string>
  canExportGasViaPorts(key: string): boolean
}
export interface Exits {
  openGasCount: number
  openSolidPorts: { d: number; sx: number; sy: number; filter: string[] }[]
}
