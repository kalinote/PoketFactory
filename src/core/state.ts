import { createSpace } from '@/world/space/geometry'
import { createAtmosphere } from '@/data/atmosphere'
import { BIOMES } from '@/data/biomes'
import type { GameServices, GameState } from './types/game'

/** A fresh simulation needs no window, renderer or storage provider. */
export function createGame({
  random = Math.random,
  emit = () => {},
  storage = null,
}: Partial<GameServices> = {}): GameState {
  return {
    random,
    emit,
    storage,
    world: {
      level: 0,
      space: createSpace(),
      media: new Map(),
      atmosphere: createAtmosphere(),
      boundaryFlow: { airSL: 0, waterL: 0, exhaustSL: 0, returnL: 0 },
      mixingTime: 0,
      envTempGrid: [],
      envWindBoost: [],
      envWindDir: [],
      mapSeed: 'F-2026',
      currentBiome: BIOMES[0],
      hubOrigin: { x: 4, y: 5 },
      hubTiles: new Set(),
      ores: {},
      obstacles: {},
      grid: [],
      powerState: {
        networks: [],
        links: [],
        totalSupply: 0,
        totalDemand: 0,
      },
    },
    economy: {
      coins: 120,
      deliveredFluids: {},
      hubFluidCoinFrac: 0,
      deliveredCounts: {},
      bailoutTimer: 0,
    },
    progress: {
      orderIndex: 0,
      orderProgress: 0,
      currentOrder: null,
      stageIndex: 0,
      stageProg: {},
      activePerks: [],
      pendingPerkChoices: [],
      freeContracts: [],
      selectedContractIdx: 0,
      contractSeq: 1,
    },
    runtime: {
      saveStatus: 'ready',
      placeDir: 1,
      paused: false,
      speedMult: 1,
      creativeMode: false,
      beltAnimTime: 0,
      telemetryAccum: 0,
      telemetrySec: 0,
    },
  }
}
