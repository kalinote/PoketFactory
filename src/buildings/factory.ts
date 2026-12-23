import type { RecipeId } from '@/data/recipes'
import { direction } from '@/core/directions'
import { AMBIENT_TEMP, INTAKE_BASE_RPM, PACKER_DEFAULT_COUNT, PACKER_DEFAULT_INTERVAL } from '@/data/balance'

import type { Building } from '@/core/types/building'
import type { BuildingId } from '@/data/buildings'

export function createBuilding<K extends BuildingId>(type: K, dir: number, recipe?: RecipeId): Building<K>
export function createBuilding(type: BuildingId, inputDir: number, recipe: RecipeId = 'circuit'): Building {
  const dir = direction(inputDir)
  const stats = { activeSec: 0, totalSec: 0, stateTag: '待机', powerRatio: 1, powered: false, netId: -1 }
  if (type === 'belt' || type === 'insulated_belt') {
    return { type, dir, item: null, ...stats }
  }
  if (type === 'miner') {
    return { type: 'miner', dir, timer: 0, outputItem: null, ...stats }
  }
  if (type === 'smelter' || type === 'furnace') {
    return {
      type,
      dir,
      solidOutDir: dir,
      gasOutDir: (dir + 1) % 4,
      fuelInDir: -1,
      solidOutMask: 1 << (dir & 3),
      gasOutMask: 1 << ((dir + 1) % 4),
      fuelInMask: 0,
      portFilters: {},
      fuelBuf: [],
      activeFuelId: null,
      targetTempC: type === 'smelter' ? 750 : 0,
      backPressBar: 0,
      burnEnabled: true,
      burnTimer: 0,
      chamberTemp: AMBIENT_TEMP,
      chamberPress: 0,
      solids: [], // [{ type, temp }], dynamic cap
      gasesIn: {}, // { o2, co, co2, steam, h2 } in SL
      waterInL: 0,
      ch3ohInL: 0,
      gasOutBuf: {},
      liqOutBuf: {},
      gasOutTemp: AMBIENT_TEMP,
      progress: 0,
      activeRuleId: null,
      lastRuleId: null,
      outputItem: null,
      outputQueue: [],
      solidFilter: 'auto',
      gasFilter: 'auto',
      pendingRuleId: null,
      portWarn: '',
      outputTemp: AMBIENT_TEMP,
      ...stats,
    }
  }
  if (type === 'tank_ext') {
    return {
      type: 'tank_ext',
      dir: 0,
      modRole: 'cap', // 'cap' | 'insulate' | 'stir'
      topPortMask: 0,
      closedMask: 0,
      portFilters: {},
      ...stats,
    }
  }
  if (type === 'chamber_ext') {
    return {
      type: 'chamber_ext',
      dir: 0,
      modRole: 'port', // 'port' | 'catalyst' | 'insulate'
      solidOutDir: -1,
      gasOutDir: -1,
      fuelInDir: -1,
      solidOutMask: 0,
      gasOutMask: 0,
      fuelInMask: 0,
      portFilters: {},
      solidFilter: 'auto',
      gasFilter: 'auto',
      ...stats,
    }
  }
  if (type === 'intake') {
    return {
      type: 'intake',
      dir,
      blowMode: 'mixed',
      speedMult: 1,
      targetRpm: INTAKE_BASE_RPM,
      actualRpm: 0,
      lastFlowSLs: 0,
      blowingEnv: false,
      ...stats,
    }
  }
  if (type === 'assembler') {
    return {
      type: 'assembler',
      dir,
      recipe,
      buffer: {},
      bufferTemps: {},
      progress: 0,
      crafting: false,
      outputItem: null,
      outputTemp: AMBIENT_TEMP,
      ...stats,
    }
  }
  if (type === 'bridge') {
    return { type: 'bridge', dir: 0, nsPulse: 0, ewPulse: 0, nsColor: null, ewColor: null, ...stats }
  }
  if (type === 'splitter') {
    return { type: 'splitter', dir, item: null, rr: 0, ...stats }
  }
  if (type === 'merger') {
    return {
      type: 'merger',
      dir,
      mode: 'alternate',
      inSlots: { L: null, C: null, R: null },
      rr: 0,
      syncQueue: [],
      ...stats,
    }
  }
  if (type === 'packer') {
    return {
      type: 'packer',
      dir,
      mode: 'pack',
      packPolicy: 'count',
      packIntervalSec: PACKER_DEFAULT_INTERVAL,
      packTargetCount: PACKER_DEFAULT_COUNT,
      packTimer: 0,
      buf: [],
      outQueue: [],
      ...stats,
    }
  }
  if (type === 'bottler') {
    return {
      type: 'bottler',
      dir,
      mode: 'fill',
      fluids: {},
      fluidType: null,
      volL: 0,
      temp: AMBIENT_TEMP,
      outQueue: [],
      ...stats,
    }
  }
  if (type === 'storage') {
    return {
      type: 'storage',
      dir,
      outMask: 1 << (dir & 3),
      rr: 0,
      items: [],
      outTimer: 0,
      outPaused: false,
      portFilters: {},
      ...stats,
    }
  }
  if (type === 'pump') {
    return { type: 'pump', dir, ...stats }
  }
  if (type === 'pipe' || type === 'insulated_pipe' || type === 'hp_pipe') {
    return {
      type,
      dir: 0,
      fluids: {},
      fluidType: null,
      volL: 0,
      temp: 25,
      pressure: 0,
      lastFlowLS: 0,
      ...stats,
    }
  }
  if (type === 'caster') {
    return {
      type: 'caster',
      dir,
      mold: 'gear',
      temp: AMBIENT_TEMP,
      inFluids: {},
      inTemp: AMBIENT_TEMP,
      castTemp: AMBIENT_TEMP,
      crafting: false,
      progress: 0,
      activeMat: null,
      outputItem: null,
      outputTemp: AMBIENT_TEMP,
      outputMat: null,
      ...stats,
    }
  }
  if (type === 'valve') {
    return {
      type: 'valve',
      dir,
      open: true,
      flowRate: 1.0,
      fluids: {},
      fluidType: null,
      volL: 0,
      temp: 25,
      pressure: 0,
      lastFlowLS: 0,
      ...stats,
    }
  }
  if (type === 'steam_trap') {
    return { type: 'steam_trap', dir, draining: false, lastDrainLS: 0, ...stats }
  }
  if (type === 'tank' || type === 'hp_tank') {
    return {
      type,
      dir: 0,
      fluids: {},
      fluidType: null,
      volL: 0,
      solids: [],
      outputQueue: [],
      topPortMask: 0,
      closedMask: 0,
      portFilters: {},
      gasMix: 0,
      gasPress: 0,
      liqHead: 0,
      ventOpen: false,
      ventingNow: false,
      activeRuleId: null,
      lastRuleId: null,
      progress: 0,
      boilingNow: false,
      temp: 25,
      pressure: 0,
      lastFlowLS: 0,
      ...stats,
    }
  }
  if (type === 'compressor') {
    return { type: 'compressor', dir, ...stats }
  }
  if (type === 'regulator') {
    return { type: 'regulator', dir, genKW: 0, throttle: true, ...stats }
  }
  if (type === 'membrane') {
    return { type, dir, film: 'polymer', area: 1, permeate: {}, residue: {}, ...stats }
  }
  if (type === 'gas_sep') {
    const pDir = dir
    const wDir = (dir + 1) % 4
    return {
      type: 'gas_sep',
      dir,
      targetGas: 'co',
      pureOutDir: pDir,
      wasteOutDir: wDir,
      outMask: (1 << pDir) | (1 << wDir),
      portFilters: { [pDir]: ['co'] },
      ...stats,
    }
  }
  if (type === 'electrolyzer') {
    return {
      type: 'electrolyzer',
      dir,
      h2OutDir: dir,
      o2OutDir: (dir + 1) % 4,
      waterInL: 0,
      working: false,
      ...stats,
    }
  }
  if (type === 'vent') {
    return { type: 'vent', dir: 0, venting: false, ventRate: 0, ...stats }
  }
  if (type === 'heat_pipe') {
    return {
      type: 'heat_pipe',
      dir: 0,
      temp: AMBIENT_TEMP,
      lastTransferKW: 0,
      heatFlowDir: -1,
      closedMask: 0,
      ...stats,
    }
  }
  if (type === 'heat_exchanger') {
    return {
      type: 'heat_exchanger',
      dir: 0,
      temp: AMBIENT_TEMP,
      fluids: {},
      fluidType: null,
      volL: 0,
      pressure: 0,
      lastFlowLS: 0,
      lastTransferKW: 0,
      closedMask: 0,
      fluidClosedMask: 0,
      ...stats,
    }
  }
  if (type === 'turbine') {
    return { type: 'turbine', dir, genKW: 0, lastInTemp: AMBIENT_TEMP, ...stats }
  }
  if (type === 'hydro_turbine') {
    return { type: 'hydro_turbine', dir, genKW: 0, lastInPress: 0, ...stats }
  }
  if (type === 'cell') {
    return {
      type: 'cell',
      dir,
      anode: [],
      cathode: [],
      electrolyte: {},
      gasIn: {},
      gasOutBuf: {},
      liqOutBuf: {},
      temp: AMBIENT_TEMP,
      genKW: 0,
      smoothKW: 0,
      chargeKW: 0,
      smoothChargeKW: 0,
      cellMode: 'auto',
      circuit: 'grid',
      divided: true,
      activeSystemId: null,
      voltageV: 0,
      socPct: 0,
      ironConsFrac: 0,
      pbRxnProg: 0,
      pbChargeProg: 0,
      closedMask: 0,
      ...stats,
    }
  }
  if (type === 'solar') {
    return { type: 'solar', dir: 0, ...stats }
  }
  if (type === 'coal_gen') {
    return {
      type: 'coal_gen',
      dir: 0,
      temp: AMBIENT_TEMP,
      fuelQueue: [],
      burnTimer: 0,
      burning: false,
      ...stats,
    }
  }
  if (type === 'relay') {
    return { type: 'relay', dir: 0, ...stats }
  }
  if (type === 'terminal') {
    return { type: 'terminal', dir: 0, ...stats }
  }
  const unknownType: never = type
  throw new Error('未知建筑：' + unknownType)
}

// Only the loader (and the historical regression fixtures) use these
// defaults. The catalog and sampling tools always create a new device.
export const versionedDevices = new Set<BuildingId>([
  'intake',
  'regulator',
  'cell',
  'tank',
  'hp_tank',
  'tank_ext',
  'chamber_ext',
  'smelter',
  'furnace',
  'hydro_turbine',
  'steam_trap',
  'assembler',
  'bottler',
  'coal_gen',
  'gas_sep',
  'electrolyzer',
])

export function createLegacyBuilding<K extends BuildingId>(
  type: K,
  dir: number,
  recipe?: RecipeId,
): Building<K> {
  const b = createBuilding(type, dir, recipe)
  if (versionedDevices.has(type)) b.legacy = true
  if (b.type === 'intake') b.blowMode = 'auto'
  if (b.type === 'regulator') b.throttle = false
  if (b.type === 'cell') {
    b.circuit = undefined
    b.divided = undefined
  }
  return b
}
