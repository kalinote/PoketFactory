import type { Amounts } from './material'
import type { Direction } from './building'

export type AirLayer = 0 | 1

// Reference column. Metric worlds use amountSL/volumeL as background
// concentration only. Legacy maps split both fields between layers.
export interface AirSpace {
  fractions: Amounts
  amountSL: number
  volumeL: number
  tempC: number
  opening: number
  permeability: number
  room: number
}

export interface AirRegion extends Partial<AirSpace> {
  x: number
  y: number
  width: number
  height: number
}

export interface AirMap {
  version: 1 | 2
  layers: 1 | 2
  base: AirSpace
  regions: AirRegion[]
  wind?: { dir: Direction; speed: number }
}

export interface AirFlow {
  dx: number
  dy: number
  rise: number
  from?: number
  toward?: number
  strongestIn?: number
  strongestOut?: number
  incoming: number
  outgoing: number
  outsideIn: number
  outsideOut: number
  reaction?: string
  heat?: number
}

export interface AirEvent {
  /** The older high port samples Z+1 from a machine on Z0. */
  sourceLevel: number
  action: '取气' | '排气' | '燃烧耗氧' | '排气受阻' | '缺氧'
  at: number
  amount: number
}

export interface Atmosphere {
  map: AirMap
  // Compiled column overrides and the static edges between unlike backgrounds.
  spaces: Map<number, AirSpace>
  interfaces: Set<number>
  jets: Map<number, { dir: Direction; speed: number }>
  flows: Map<number, AirFlow>
  events: Map<number, AirEvent>
  clock: number
  // Cumulative exchange with the outdoor reservoir, by component.
  imported: Amounts
  exported: Amounts
}
