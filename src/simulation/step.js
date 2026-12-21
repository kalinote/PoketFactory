import { applyPressureHeat, propagatePressure, updatePressure } from '@/simulation/fluid/pressure'
import { pumpWater } from '@/simulation/fluid/pump'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { recoverFunds } from '@/simulation/economy'
import { resetMovement } from '@/simulation/logistics/reset'
import { sampleAllBuildingsTelemetry } from '@/simulation/telemetry'
import { solveConduction } from '@/simulation/thermal/conduction'
import { stepEnvironmentTemperature } from '@/simulation/environment/temperature'
import { tickStageSteadyGoals } from '@/progression/stages'
import { transferFluids } from '@/simulation/fluid/flow'
import { updateDevices } from '@/simulation/fluid/devices'
import { updateIntakes } from '@/simulation/environment/intake'
import { updateProduction } from '@/simulation/production/update'

export function stepSimulation(game, dt) {
  game.runtime.beltAnimTime += dt
  recoverFunds(game, dt)
  resetMovement(game, dt)
  // One row-major pass per stage. A cell can observe a neighbour changed earlier this tick.
  updateProduction(game, dt)
  const prevPressures = updatePressure(game, dt)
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
  // Step ground environment temperature diffusion & atmospheric dissipation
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
