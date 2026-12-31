import { indexMachines, releaseMachines } from './machines'
import { syncMeter } from './space/reactionMeter'
import { finishInclines, type BeltArrival } from './logistics/belt'
import { propagateSpatialPressure } from './fluid/pressure'
import { cellId } from '@/world/space/geometry'
import { stepSpatialHeat } from './space/thermal'
import { stepHydraulics } from './hydraulics/solve'
import type { Circuit } from './hydraulics/graph'
import { stepPorts } from './space/ports'
import { stepLiquids } from './space/liquid'
import { atLevel, occupiedLevels } from '@/world/space/levels'
import type { GameState } from '@/core/types/game'
import { observeStudies } from '@/progression/engineering'
import { tickStageSteadyGoals } from '@/progression/stages'
import { recoverFunds } from '@/simulation/economy'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { stepMedia } from './environment/media'
import { updateIntakes } from '@/simulation/environment/intake'
import { stepEnvironmentTemperature } from '@/simulation/environment/temperature'
import { sampleAllControls } from '@/simulation/fluid/control'
import { updateDevices } from '@/simulation/fluid/devices'
import { transferFluids } from '@/simulation/fluid/flow'
import { applyPressureHeat, propagatePressure, updatePressure } from '@/simulation/fluid/pressure'
import { pumpWater } from '@/simulation/fluid/pump'
import { resetMovement } from '@/simulation/logistics/reset'
import { updateProduction } from '@/simulation/production/update'
import { sampleAllBuildingsTelemetry } from '@/simulation/telemetry'
import { solveConduction, conductInclines } from '@/simulation/thermal/conduction'

export function stepSimulation(game: GameState, dt: number) {
  const viewed = game.world.level
  const source = game
  game = atLevel(game, 0)
  if (game.world.space.enabled) game.world.space.elapsed += dt
  const external = game.world.boundaryFlow
  external.airSL = external.waterL = external.exhaustSL = external.returnL = 0
  game.runtime.beltAnimTime += dt
  recoverFunds(game, dt)
  const worlds = occupiedLevels(game.world)
  indexMachines(worlds)
  try {
    runSystems(game, source, viewed, worlds, dt)
  } finally {
    releaseMachines(worlds)
  }
  game.emit({ type: 'tick' })
}

function runSystems(
  game: GameState,
  source: GameState,
  viewed: number,
  worlds: ReturnType<typeof occupiedLevels>,
  dt: number,
) {
  if (game.progress.studies?.length) game.world.space.meters = []
  for (const world of sampleAllControls(game, worlds, dt)) recomputePowerGrid(atLevel(game, world.level))
  const ready = []
  const seeds: number[] = []
  const arrivals: BeltArrival[] = []
  const pumpReports = new Map<number, () => void>()
  for (const world of worlds) {
    const local = atLevel(game, world.level)
    // Suppress positional effects belonging to a hidden slice.
    const plane =
      world.level === viewed
        ? local
        : {
            ...local,
            emit: (event: Parameters<GameState['emit']>[0]) => {
              if (!('x' in event)) source.emit(event)
            },
          }
    const prev = prepareMachinery(plane, dt, seeds, arrivals, pumpReports)
    ready.push({ plane, prev })
  }
  if (arrivals.length) finishInclines(game, arrivals, dt)
  if (seeds.length) propagateSpatialPressure(game, seeds.slice())
  const circuit = stepHydraulics(game, dt, pumpReports.keys())
  for (const finish of pumpReports.values()) finish()
  for (const { plane, prev } of ready) stepMachinery(plane, dt, prev, circuit)
  if (game.world.space.enabled) {
    if (game.world.space.joints.size) conductInclines(game, dt)
    stepPorts(game, dt, circuit)
    stepLiquids(game, dt)
    stepSpatialHeat(game, dt)
  }
  stepMedia(game, dt)
  if (game.world.space.chemistry) syncMeter(game)
  for (const world of worlds) stepEnvironmentTemperature(atLevel(game, world.level), dt)
  if (game.world.space.meters || game.world.space.projects?.length) {
    observeStudies(game, dt)
    game.world.space.meters = undefined
  }
  tickStageSteadyGoals(game, dt)
  game.runtime.telemetryAccum += dt
  if (game.runtime.telemetryAccum >= 1) {
    game.runtime.telemetryAccum -= 1
    if (game.runtime.telemetryAccum >= 1) game.runtime.telemetryAccum = 0
    for (const world of worlds) sampleAllBuildingsTelemetry(atLevel(game, world.level))
  }
}

function prepareMachinery(
  game: GameState,
  dt: number,
  seeds: number[],
  arrivals: BeltArrival[],
  pumpReports: Map<number, () => void>,
) {
  resetMovement(game, dt)
  // One row-major pass per stage. A cell can observe a neighbour changed earlier this tick.
  updateProduction(game, dt, arrivals)
  const prevPressures = updatePressure(game, dt)
  const pressureSeeds = pumpWater(game, dt, pumpReports)
  updateIntakes(game, dt)
  if (game.world.space.enabled) {
    for (const { x, y } of pressureSeeds) seeds.push(cellId(x, y, game.world.level))
  } else propagatePressure(game, pressureSeeds)
  return prevPressures
}

function stepMachinery(
  game: GameState,
  dt: number,
  prevPressures: ReturnType<typeof updatePressure>,
  circuit?: Circuit,
) {
  const { thermalConduits, regulatorPowerChanged } = updateDevices(game, dt, circuit)
  solveConduction(game, thermalConduits, dt)
  if (regulatorPowerChanged) {
    recomputePowerGrid(game)
    game.emit({ type: 'hud' })
  }
  applyPressureHeat(prevPressures)
  transferFluids(game, dt)
}
