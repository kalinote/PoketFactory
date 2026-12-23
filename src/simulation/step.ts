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
import { solveConduction } from '@/simulation/thermal/conduction'

export function stepSimulation(game: GameState, dt: number) {
  const external = game.world.boundaryFlow
  external.airSL = external.waterL = external.exhaustSL = external.returnL = 0
  game.runtime.beltAnimTime += dt
  recoverFunds(game, dt)
  resetMovement(game, dt)
  // One row-major pass per stage. A cell can observe a neighbour changed earlier this tick.
  updateProduction(game, dt)
  const prevPressures = updatePressure(game, dt)
  if (sampleControls(game)) recomputePowerGrid(game)
  const pressureSeeds = pumpWater(game, dt)
  updateIntakes(game, dt)
  propagatePressure(game, pressureSeeds)
  const { thermalConduits, regulatorPowerChanged } = updateDevices(game, dt)
  solveConduction(game, thermalConduits, dt)
  if (regulatorPowerChanged) {
    recomputePowerGrid(game)
    game.emit({ type: 'hud' })
  }
  applyPressureHeat(prevPressures)
  transferFluids(game, dt)
  // Gas carries sensible heat. The surface diffuses it in a separate reservoir.
  stepMedia(game, dt)
  stepEnvironmentTemperature(game, dt)

  // Advance steady-state power & pressure stage goals
  tickStageSteadyGoals(game, dt)

  // Sample building telemetry once per simulated second for the Stats tab
  game.runtime.telemetryAccum += dt
  if (game.runtime.telemetryAccum >= 1.0) {
    game.runtime.telemetryAccum -= 1.0
    if (game.runtime.telemetryAccum >= 1.0) game.runtime.telemetryAccum = 0
    sampleAllBuildingsTelemetry(game)
  }

  game.emit({ type: 'tick' })
}
