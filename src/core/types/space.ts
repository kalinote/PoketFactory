import type { Direction } from './building'
import type { WorldState } from './game'

export type Face = Direction | 4 | 5
export type Site = { x: number; y: number; z: number }
export type Plate = 'iron' | 'copper' | 'insulated'
export type Fitting = 'wall' | 'valve' | 'inlet' | 'outlet' | 'pipe' | 'heat'
export interface Panel {
  /** Cell on the inside. Facing outward from here. */
  cell: number
  dir: Face
  material: Plate
  fitting: Fitting
  opening: number
  height: number
  temp: number
  thickness: number
  paid: number
  /** Last measured rates, derived and not persisted. */
  rate?: number
  heat?: number
  medium?: 'liquid' | 'gas'
  steamRate?: number
  back?: number
  message?: string
}
export interface Water {
  liters: number
  temp: number
}
export interface SpaceLedger {
  lakeIn: number
  lakeOut: number
  pipeIn: number
  pipeOut: number
  gasIn: number
  gasOut: number
  steamIn: number
  steamOut: number
  vaporized: number
  condensed: number
  heatIn: number
  heatOut: number
  latent: number
  excavated: number
  filled: number
}
export interface Space {
  enabled: boolean
  minZ: number
  maxZ: number
  /** Optional per-cell capacity override for scaled maps. */
  liters?: number
  /** Only floors carrying machines have a planar simulation. */
  levels: Map<number, WorldState>
  /** Cells whose solidity differs from the original terrain. */
  changed: Set<number>
  panels: Map<number, Panel>
  water: Map<number, Water>
  ledger: SpaceLedger
  elapsed: number
  revision: number
  /** Derived diagnostics. */
  active: number
  flows: Map<number, number>
  currents: Map<number, { dir: Face; rate: number }>
  phaseRates: Map<number, number>
}
