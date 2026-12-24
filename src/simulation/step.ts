import { finishInclines, type BeltArrival } from './logistics/belt'
import { propagateSpatialPressure } from './fluid/pressure'
import { cellId } from '@/world/space/geometry'
import { stepSpatialHeat } from './space/thermal'
import { stepPorts } from './space/ports'
import { stepLiquids } from './space/liquid'
import { atLevel, occupiedLevels } from '@/world/space/levels'
import type { GameState } from '@/core/types/game'
import { tickStageSteadyGoals } from '@/progression/stages'
import { recoverFunds } from '@/simulation/economy'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { stepMedia } from './environment/media'
import { updateIntakes } from '@/simulation/environment/intake'
import { stepEnvironmentTemperature } from '@/simulation/environment/temperature'
import { sampleControls } from '@/simulation/fluid/control'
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
  const ready = []
  const seeds: number[] = []
  const arrivals: BeltArrival[] = []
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
    const prev = prepareMachinery(plane, dt, seeds, arrivals)
    ready.push({ plane, prev })
  }
  if (arrivals.length) finishInclines(game, arrivals, dt)
  if (seeds.length) propagateSpatialPressure(game, seeds)
  for (const { plane, prev } of ready) stepMachinery(plane, dt, prev)
  if (game.world.space.enabled) {
    if (game.world.space.joints.size) conductInclines(game, dt)
    stepPorts(game, dt)
    stepLiquids(game, dt)
    stepSpatialHeat(game, dt)
  }
  stepMedia(game, dt)
  for (const world of worlds) stepEnvironmentTemperature(atLevel(game, world.level), dt)
  tickStageSteadyGoals(game, dt)
  game.runtime.telemetryAccum += dt
  if (game.runtime.telemetryAccum >= 1) {
    game.runtime.telemetryAccum -= 1
    if (game.runtime.telemetryAccum >= 1) game.runtime.telemetryAccum = 0
    for (const world of worlds) sampleAllBuildingsTelemetry(atLevel(game, world.level))
  }
  game.emit({ type: 'tick' })
}

function prepareMachinery(game: GameState, dt: number, seeds: number[], arrivals: BeltArrival[]) {
  resetMovement(game, dt)
  // One row-major pass per stage. A cell can observe a neighbour changed earlier this tick.
  updateProduction(game, dt, arrivals)
  const prevPressures = updatePressure(game, dt)
  if (sampleControls(game)) recomputePowerGrid(game)
  const pressureSeeds = pumpWater(game, dt)
  updateIntakes(game, dt)
  if (game.world.space.panels.size || game.world.space.joints.size) {
    for (const { x, y } of pressureSeeds) seeds.push(cellId(x, y, game.world.level))
  } else propagatePressure(game, pressureSeeds)
  return prevPressures
}

function stepMachinery(game: GameState, dt: number, prevPressures: ReturnType<typeof updatePressure>) {
  const { thermalConduits, regulatorPowerChanged } = updateDevices(game, dt)
  solveConduction(game, thermalConduits, dt)
  if (regulatorPowerChanged) {
    recomputePowerGrid(game)
    game.emit({ type: 'hud' })
  }
  applyPressureHeat(prevPressures)
  transferFluids(game, dt)
}
