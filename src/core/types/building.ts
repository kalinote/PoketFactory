import type { ItemId } from '@/data/items'
import type { FluidId } from '@/data/fluids'
import type { RecipeId } from '@/data/recipes'
import type { BuildingId } from '@/data/buildings'
import type { Amounts, BeltItem, Item, Material } from './material'

export type Direction = 0 | 1 | 2 | 3
export type PortFilters = Record<number, string[]>
export interface Position {
  x: number
  y: number
}
export interface Box {
  x1: number
  y1: number
  x2: number
  y2: number
}
export interface Snapshot {
  s: number
  t: number | null
  p: number | null
  eff: number
  kw: number | null
  flow: number | null
  vol: number | null
  gas: number | null
  rpm: number | null
  work: number
}

export const SIGNALS = [
  'temperature',
  'pressure',
  'level',
  'depth',
  'surface',
  'liquidTemp',
  'airTemp',
  'absolute',
  'headspace',
  'liquidFlow',
  'gasFlow',
  'fraction',
  'componentLiquid',
  'componentGas',
  'differential',
] as const
export type Signal = (typeof SIGNALS)[number]
export interface Probe {
  z: number
  kind: 'device' | 'cell' | 'panel'
  face?: import('./space').Face
  /** Bound only on confirmation. Replacement at the same position is a different object. */
  tag?: number
}
export interface SignalControl extends Position {
  component?: string
  logic?: number
  trip?: number
  locked?: boolean
  override?: boolean
  signal: Signal
  low: number
  high: number
  above: boolean
  running: boolean
  probe?: Probe
  manual?: boolean
  /** Last requested automatic position, independent of fail-safe travel. */
  latch?: boolean
  failOpen?: number
  delay?: number
  remaining?: number
  average?: boolean
  last?: number
  changes?: number
  /** One saved, completed-frame sample until the live meters update. */
  resume?: number
}
interface Controlled {
  /** Unwired stop. Wired take-over uses control.running and keeps its hysteresis latch. */
  manualStop?: boolean
  control?: SignalControl
  signalValue?: number | null
}
export interface StreamReading {
  flow: number
  kind: 'gas' | 'liquid'
  inlet: number
  outlet: number
  dir: Direction
}
export interface EnergyReading {
  // Heat already carried away by the pumped fluid. Do not also emit
  // this amount into the surroundings as motor heat.
  fluidHeatKW?: number
  drawKW: number
  workKW: number
  generationKW: number
  usedKW?: number
  curtailedKW?: number
  electrical?: {
    openV: number
    terminalV: number
    currentKA: number
    oxidation: string
    reduction: string
    lossV: number
    wearFraction?: number
  }
  heatKW: number
  products: Amounts
  requestKW?: number
}
interface BuildingBase {
  relic?: 'depot' | 'waterworks' | 'foundry'
  sensorTag?: number
  missing?: string[]
  legacy?: boolean
  minPurity?: Record<number, number>
  flowWarning?: string
  /** Net environment-to-line heat flow, derived each update. */
  wallKW?: number
  highPort?: boolean
  energy?: EnergyReading
  dir: Direction
  activeSec: number
  totalSec: number
  stateTag: string
  powerRatio: number
  powered: boolean
  netId: number
  _hist?: Snapshot[]
  closedMask?: number
  portFilters?: PortFilters
}

export interface FluidVolume {
  fluids: Amounts
  fluidType: FluidId | null
  volL: number
  temp: number
}
/** Derived at the last liquid displacement, never a second inventory. */
export interface HydroReading {
  rate: number
  inlet: number
  outlet: number
  work: number
  pumpKW: number
  pumpIds?: number[]
  reason: string
}
export interface HeadReading {
  filled: boolean
  highest: number
  limit?: number
  reason?: string
  availableBar?: number
  lossBar?: number
  pumped?: boolean
  purge?: boolean
  flowLS: number
}
interface Vessel extends FluidVolume {
  head?: HeadReading
  /** Outward signed L/s or SL/s for each face. */
  meterDt?: number
  faceRates?: number[]
  gasFaceRates?: number[]
  // Solid inventory in liquid-equivalent litres, keyed by the corresponding liquid.
  frozen?: Amounts
  // Incompatible mobile phase held in a single-phase pipe until drained.
  held?: Amounts
  solidifiedWarn?: boolean
  pressure: number
  lastFlowLS: number
  lastPhaseEvent?: string
  isDirect?: false
}

export interface DirectIntake {
  inFluids?: Amounts
  inTemp?: number
  inPress?: number
}

// Rebuilt on each simulation tick. No additional state is needed in saves.
export interface ThermalReport {
  flue?: {
    blocked?: boolean
    oxygenSLs?: number
    supply?: number
    ducted?: boolean
    co2: number
    products: Amounts
    collected: boolean
  }
  capacity: number
  rejected?: number
  heating: number
  reaction: number
  phase: number
  environment: number
  incoming: number
  outgoing: number
  from: number
  to: number
  limit: 'cold' | 'slow' | 'pressure' | 'output' | 'equilibrium' | 'contact' | null
  threshold: number
  candidate?: string
  drive?: number
  kinetics?: { area: number; residence: number; partial: Amounts; shares?: Amounts; catalyzed?: boolean }
  separation?: {
    vaporFractions?: Amounts
    gas?: string
    methanolFraction?: number
    absorbedSL?: number
    contact: number
  }
}
interface Reactor {
  thermal?: ThermalReport
  solids: Item[]
  outputQueue: Item[]
  activeRuleId: string | null
  lastRuleId: string | null
  progress: number
  boilingNow?: boolean
}

interface TankFields extends Reactor, Vessel {
  _capL?: number
  _maxBar?: number
  topPortMask: number
  lastGasFlow?: number
  gasMix: number
  gasPress: number
  liqHead: number
  ventOpen: boolean
  ventingNow: boolean
}

interface ChamberPorts {
  solidOutDir: number
  gasOutDir: number
  fuelInDir: number
  solidOutMask: number
  gasOutMask: number
  fuelInMask: number
  solidFilter: string
  gasFilter: string
}
interface ChamberFields extends ChamberPorts, Reactor {
  fuelBuf: Item[]
  activeFuelId: string | null
  targetTempC: number
  backPressBar: number
  burnEnabled: boolean
  burnTimer: number
  chamberTemp: number
  chamberPress: number
  gasesIn: Amounts
  waterInL: number
  ch3ohInL: number
  boilingLiquid?: string
  liquidFeed?: Amounts
  surfaceStock?: Amounts
  gasOutBuf: Amounts
  liqOutBuf: Amounts
  gasOutTemp: number
  outputItem: ItemId | null
  outputTemp: number
  pendingRuleId: string | null
  portWarn: string
  effectiveBackPressBar?: number
  effectiveTargetTempC?: number
  gasPortRR?: number
  solidPortRR?: number
  gasifyCoalRem?: number
  gasifyingNow?: boolean
  combustingNow?: boolean
}
interface Generator extends DirectIntake {
  warmSeconds?: number
  expander?: boolean
  stream?: StreamReading
  genKW: number
  lastInPress?: number
  smoothKW?: number
  rotorSpeed?: number
}

interface CellFields {
  circuit?: 'rated' | 'grid' | 'open'
  biasV?: number
  electrodeWear?: Amounts
  reactionLabel?: string
  reactionEquation?: string
  storageActive?: boolean
  thermal?: ThermalReport
  splitProducts?: boolean
  divided?: boolean
  splitGas?: Amounts
  testKW?: number
  anode: Item[]
  cathode: Item[]
  electrolyte: Amounts
  gasIn: Amounts
  gasOutBuf: Amounts
  liqOutBuf: Amounts
  temp: number
  genKW: number
  smoothKW: number
  chargeKW: number
  smoothChargeKW: number
  cellMode: string
  activeSystemId: string | null
  voltageV: number
  socPct: number
  ironConsFrac: number
  pbRxnProg: number
  pbChargeProg: number
}

interface Fields {
  belt: { item: BeltItem | null }
  insulated_belt: Fields['belt']
  splitter: Fields['belt'] & { rr: number }
  miner: { timer: number; outputItem: ItemId | null; _hasOut?: boolean }
  smelter: ChamberFields
  furnace: ChamberFields & { ducted?: boolean; fireAir?: Amounts; fireTemp?: number }
  chamber_ext: ChamberPorts & { modRole: string }
  tank_ext: { modRole: string; topPortMask: number }
  intake: {
    blowMode: string
    speedMult: number
    targetRpm: number
    actualRpm: number
    lastFlowSLs: number
    blowingEnv: boolean
  }
  assembler: {
    recipe: RecipeId
    buffer: Amounts
    bufferTemps: Record<string, number[]>
    bufferMats?: Record<string, (Material | null)[]>
    outputMat?: Material | null
    progress: number
    crafting: boolean
    outputItem: ItemId | null
    outputTemp: number
  }
  bridge: { nsPulse: number; ewPulse: number; nsColor: string | null; ewColor: string | null }
  merger: { mode: string; inSlots: Record<string, Item | null>; rr: number; syncQueue: Item[] }
  packer: {
    mode: 'pack' | 'unpack'
    packPolicy: 'count' | 'timer'
    packIntervalSec: number
    packTargetCount: number
    packTimer: number
    buf: Item[]
    outQueue: Item[]
  }
  bottler: FluidVolume & { sealBar?: number; mode: 'fill' | 'empty'; outQueue: Item[] }
  storage: { outMask: number; rr: number; items: Item[]; outTimer: number; outPaused: boolean }
  pump: Controlled & { lastWaterLS?: number; lastFractions?: Amounts }
  pipe: Vessel
  hp_pipe: Vessel
  insulated_pipe: Vessel
  caster: {
    mold: string
    temp: number
    inFluids: Amounts
    inTemp: number
    castTemp: number
    solidFraction?: number
    crafting: boolean
    progress: number
    activeMat: Material | null
    outputItem: ItemId | null
    outputTemp: number
    outputMat: Material | null
  }
  valve: Controlled & Vessel & { open: boolean; flowRate: number; lastOpenRate?: number }
  steam_trap: Controlled & DirectIntake & { draining: boolean; lastDrainLS: number }
  tank: TankFields
  hp_tank: TankFields
  compressor: Controlled & DirectIntake & { stream?: StreamReading }
  regulator: Controlled & Generator & { throttle?: boolean }
  turbine: Generator & {
    lastInTemp: number
    lastFlowSLs?: number
    lastPressKW?: number
    lastThermalKW?: number
  }
  hydro_turbine: Generator & { lastFlowLS?: number; runner?: HydroReading }
  membrane: DirectIntake & {
    film: import('@/data/membranes').Film
    area: number
    permeate: Amounts
    residue: Amounts
    permeateTemp?: number
    residueTemp?: number
    permeateBar?: number
    residueBar?: number
    flux?: number
    backBar?: number
  }
  gas_sep: DirectIntake & { targetGas: string; pureOutDir: number; wasteOutDir: number; outMask: number }
  electrolyzer: {
    feedId?: string
    biasV?: number
    pendingGas?: Amounts
    h2OutDir: number
    o2OutDir: number
    waterInL: number
    working: boolean
  }
  vent: { venting: boolean; ventRate: number; dischargedSL?: number }
  heat_pipe: { thermal?: ThermalReport; temp: number; lastTransferKW: number; heatFlowDir: number }
  heat_exchanger: Vessel & {
    isolated?: boolean
    channels?: [StreamReading | null, StreamReading | null]
    thermal?: ThermalReport
    lastTransferKW: number
    fluidClosedMask: number
  }
  cell: CellFields
  solar: object
  placeholder: object
  relay: object
  terminal: object
}

/** Distribute over K so a single type check narrows all device-specific fields. */
export type Building<K extends BuildingId = BuildingId> = K extends BuildingId
  ? BuildingBase & { type: K } & Fields[K]
  : never
export type Actuator = Building<'compressor' | 'regulator' | 'valve' | 'steam_trap' | 'pump'>
export type Belt = Building<'belt' | 'insulated_belt'>
export type Chamber = Building<'furnace' | 'smelter'>
export type ChamberTile = Chamber | Building<'chamber_ext'>
export type Tank = Building<'tank' | 'hp_tank'>
export type TankTile = Tank | Building<'tank_ext'>
export type Pipe = Building<'pipe' | 'hp_pipe' | 'insulated_pipe'>
export type Container = Pipe | Tank | Building<'valve'>
export type Conduit = Building<'heat_pipe' | 'heat_exchanger'>
export type Located<T = Building> = Position & { b: T }
export type Grid = (Building | null)[][]

export interface DirectSource {
  isDirect: true
  fluids: Amounts
  temp: number
  pressure: number
}
export type IntakeMachine = Building<
  'turbine' | 'hydro_turbine' | 'compressor' | 'regulator' | 'gas_sep' | 'membrane' | 'steam_trap'
>
