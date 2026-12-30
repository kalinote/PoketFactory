import type { Amounts } from './material'
import type { Direction, SignalControl } from './building'
import type { WorldState } from './game'

export type Face = Direction | 4 | 5
export type Site = { x: number; y: number; z: number }
export type Plate = 'iron' | 'copper' | 'insulated'
export type Fitting =
  | 'wall'
  | 'valve'
  | 'inlet'
  | 'outlet'
  | 'tap'
  | 'pipe'
  | 'heat'
  | 'sieve'
  | 'diffuser'
  | 'baffle'
  | 'spill'
  | 'charge'
  | 'riser'
export interface Panel {
  /** Cell on the inside. Facing outward from here. */
  cell: number
  dir: Face
  material: Plate
  fitting: Fitting
  opening: number
  height: number
  /** Vertical span of a side opening. Omitted/zero for a point sample. */
  span?: number
  /** Open fraction and pore diameter in micrometres. */
  porosity?: number
  pore?: number
  /** Derived from attached solids, not a second inventory. */
  clog?: number
  bubbleRate?: number
  bubbleArea?: number
  otherHeat?: number
  temp: number
  thickness: number
  paid: number
  sensorTag?: number
  control?: SignalControl
  signalValue?: number | null
  driveRatio?: number
  targetOpening?: number
  /** Last measured rates, derived and not persisted. */
  rate?: number
  /** A partly submerged slit can simultaneously vent its dry section. */
  gasRate?: number
  heat?: number
  medium?: 'liquid' | 'gas'
  steamRate?: number
  rates?: Amounts
  back?: number
  message?: string
}
/** Composition in transport L. Other properties are derived, never serialized. */
export interface LiquidLayer {
  group: string
  fluids: Amounts
  liters: number
  temp: number
  capacity: number
  density: number
  viscosity: number
  conductivity: number
}
export interface LiquidCurrent {
  dir: Face
  rate: number
  inlets?: number
  /** Face-indexed signed L/s, positive inward. */
  faces?: number[]
  /** Signed m/s through the actual wetted section, when known. */
  speeds?: number[]
  /** Elevation of an upstream sill over a compressed waterfall. */
  lips?: number[]
}
export interface LiquidCell {
  /** Bottom to top, dense to light. */
  layers: LiquidLayer[]
  liters: number
}
/** Solids rest on the cell floor. Amounts are equivalent L of the original
 * liquid or loaded solution, distinct from actual occupied litres. */
export interface Grain {
  key: string
  um: number
  amount: number
  temp: number
  group: string
  /** Retained at a shared face on this side, otherwise suspended. */
  face?: number
  line?: boolean
  settled?: boolean
}
export interface Deposit {
  conductivity: number
  amounts: Amounts
  liters: number
  temp: number
  capacity: number
}
export interface MaterialLedger {
  in: Amounts
  solidIn: Amounts
  absorbed: Amounts
  released: Amounts
  out: Amounts
  vaporized: Amounts
  condensed: Amounts
  frozen: Amounts
  melted: Amounts
  precipitated: Amounts
  dissolved: Amounts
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
  carriedIn: number
  carriedOut: number
  pumpHeat: number
  atmosphericHeat: number
  groundHeat: number
  latent: number
  excavated: number
  filled: number
}
export interface WaterBoundary {
  kind: 'headwater' | 'outflow' | 'spring' | 'legacy'
  /** Map coordinate. Heights are absolute, rates are in L/s. */
  xy: number
  level: number
  limit: number
  fractions: Amounts
  temp: number
  total: number
  heat: number
  stock: Amounts
}
export interface Watershed {
  version: 1
  origin: 'new' | 'legacy'
  /** Original bed depth, independent of excavation and current fill. */
  beds: Map<number, number>
  channel: Set<number>
  boundaries: WaterBoundary[]
  initial: Amounts
  initialHeat: number
}
/** Keyed by the top cell. The foot is the elevation of the bearing surface. */
export interface Post {
  foot: number
  paid: number
  auto: boolean
}
/** One-off reference state, excluded from production and boundary counters. */
export interface ScaleTransfer {
  elapsed: number
  liquidL: number
  solidL: number
  gasSL: number
  backgroundSL: Amounts
  backgroundHeat: number
  plateHeat: number
}

export interface ProcessWindow {
  cells: number[]
  splitter: number
  product: number
  reflux?: number
  returnInlet?: number
  inTransit?: Amounts
  started: number
  goal?: number
  reached?: number
  first?: number
  initial: Amounts
  initialL: number
  feed: Amounts
  collected: Amounts
  returned: Amounts
  bottoms: Amounts
  exhaust: Amounts
  heating: number
  cooling: number
}
export interface ReactionMeter {
  reference: Amounts
  stock: Amounts
  cell: number
  started: number
  initial: Amounts
  feed: Amounts
  lost: Amounts
  net: Amounts
  heat: Amounts
}
export interface Space {
  projects?: import('./engineering').Trial[]
  nodes?: import('./automation').LogicNode[]
  chemistry?: ReactionMeter
  process?: ProcessWindow
  transfer?: ScaleTransfer
  scale: import('@/data/scale').WorldScale
  posts: Map<number, Post>
  /** Non-planar joints, addressed by cell * 6 + face, in both directions. */
  joints: Map<number, number>
  hydrology?: Watershed
  enabled: boolean
  minZ: number
  maxZ: number
  /** Only legacy worlds and historical test fixtures have explicit capacities. */
  liters?: number
  /** Only floors carrying machines have a planar simulation. */
  levels: Map<number, WorldState>
  /** Cells whose solidity differs from the original terrain. */
  changed: Set<number>
  /** A generated boulder was removed and its cell later filled with soil. */
  replacedRocks?: Set<number>
  panels: Map<number, Panel>
  liquids: Map<number, LiquidCell>
  deposits: Map<number, Deposit>
  grains: Map<number, Grain[]>
  materials: MaterialLedger
  phaseLimit: Map<number, string>
  ledger: SpaceLedger
  elapsed: number
  revision: number
  /** Changes of gate connectivity without a construction transaction. */
  gateRevision?: number
  /** Signed discharge retained between hydraulic steps. */
  momentum?: Map<number, number>
  /** Derived diagnostics. */
  active: number
  flows: Map<number, number>
  /** Optional, single-step samples from accepted transfers while the player tracks a project. */
  meters?: import('./engineering').FluidMeter[]
  /** Strongest current, plus the horizontal faces that actually received liquid this tick. */
  currents: Map<number, LiquidCurrent>
  phaseRates: Map<number, number>
}
