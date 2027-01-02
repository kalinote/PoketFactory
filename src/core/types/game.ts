import type { Space } from './space'
import type { Atmosphere } from './air'
import type { ItemId } from '@/data/items'
import type { BIOMES } from '@/data/biomes'
import type { Box, Direction, Grid, Located, Position } from './building'
import type { Amounts, EntityPredicate } from './material'

export interface PowerNode extends Located {
  idx: number
  links: number[]
}
export interface PowerNetwork {
  id: number
  nodes: PowerNode[]
  terminals: PowerNode[]
  supply: number
  baseSupply: number
  dispatchKW: number
  dispatchCount: number
  batteryDischargeKW: number
  batteryChargeKW: number
  batteryCount: number
  baseDemand: number
  demand: number
  ratio: number
}

export interface Parcel {
  fractions: Amounts
  // Gas inventory in equivalent standard litres. A recorded zero is a vacuum.
  amountSL?: number
  tempC?: number
  // Legacy air temperature relative to the surface. Water uses envTempGrid directly.
  excess?: number
}
export interface WorldState {
  level: number
  space: Space
  surface?: WorldState
  preview?: boolean
  media: Map<number, Parcel>
  atmosphere: Atmosphere
  // Actual source replacement and accepted returns during this tick.
  boundaryFlow: { airSL: number; waterL: number; exhaustSL: number; returnL: number }
  mixingTime: number
  envTempGrid: number[][]
  envWindBoost: number[][]
  envWindDir: number[][]
  mapSeed: string
  mapVersion?: 2
  currentBiome: (typeof BIOMES)[number]
  hubOrigin: Position
  hubTiles: Set<string>
  ores: Record<string, ItemId>
  obstacles: Record<string, string>
  grid: Grid
  powerState: {
    networks: PowerNetwork[]
    links: (Box & { aIdx: number; bIdx: number })[]
    totalSupply: number
    totalDemand: number
  }
}

export type GoalTemplate = EntityPredicate & {
  target: number
  label: string
  reward?: number
  unit?: string
} & (
    | { kind: 'delivery_rate'; item: ItemId; seconds: number; quota: number }
    | { kind: 'solid'; item: string }
    | { kind: 'entity_match'; castOnly?: boolean }
    | { kind: 'fluid'; fluid: string }
    | { kind: 'fluid_pair'; fluids: [string, string] }
    | {
        kind: 'steady_power' | 'steady_cell' | 'steady_press' | 'steady_turbine'
        threshold: number
        minLoad?: number
      }
  )
export type Goal = GoalTemplate & { id: string }
export interface Stage {
  id: string
  num: number
  title: string
  subtitle: string
  reqCount: number
  reward: number
  hint?: string
  requiredGoal?: string
  goals: Goal[]
  isEndless?: boolean
}
export interface ProgressState {
  studies?: import('./engineering').Study[]
  orderIndex: number
  orderProgress: number
  currentOrder: { num: number; item: ItemId; target: number; reward: number } | null
  stageIndex: number
  stageProg: Amounts
  activePerks: string[]
  pendingPerkChoices: string[]
  freeContracts: Goal[]
  selectedContractIdx: number
  contractSeq: number
}

export type SaveStatus = 'ready' | 'protected' | 'failed'

export interface RuntimeState {
  saveStatus: SaveStatus
  placeDir: Direction
  paused: boolean
  speedMult: 1 | 2
  creativeMode: boolean
  beltAnimTime: number
  telemetryAccum: number
  telemetrySec: number
}

export type GameEvent =
  | { type: 'reaction-upgrade'; sites: string[] }
  | { type: 'storage'; status: SaveStatus }
  | { type: 'save' | 'hud' | 'tick' | 'telemetry' | 'goals' | 'reset-view' | 'restored' }
  | { type: 'terrain'; cells?: ReadonlySet<number> }
  | { type: 'coin' | 'place' | 'order' | 'demolish' }
  | { type: 'toast'; message: string }
  | { type: 'perk'; choices: string[]; stage: number }
  | {
      type: 'produced'
      station: 'miner' | 'assembler' | 'caster' | 'chamber'
      x: number
      y: number
      color: string
    }
  | { type: 'income'; amount: number }
  | ({ type: 'removed' } & Position)
  | ({ type: 'spark'; color: string } & Position)
  | ({ type: 'float'; color: string; text: string } & Position)

export interface GameServices {
  random: () => number
  emit: (event: GameEvent) => void
  storage: {
    getItem(key: string): string | null
    setItem(key: string, value: string): void
    removeItem?(key: string): void
  } | null
}

export interface GameState extends GameServices {
  world: WorldState
  economy: {
    coins: number
    deliveredCounts: Amounts
    deliveredFluids: Amounts
    hubFluidCoinFrac: number
    bailoutTimer: number
  }
  progress: ProgressState
  runtime: RuntimeState
}
