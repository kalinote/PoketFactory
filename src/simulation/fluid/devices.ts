import type { Circuit } from '../hydraulics/graph'
import { getBuildingPowerDemand } from '@/buildings/kinds'
import type { GameState } from '@/core/types/game'
import { COLS, ROWS } from '@/data/balance'
import { stepCell } from '@/simulation/electricity/cell'
import { stepHydro } from '@/simulation/electricity/hydro'
import { stepRegulator } from '@/simulation/electricity/regulator'
import { stepTurbine } from '@/simulation/electricity/turbine'
import { stepCompressor } from '@/simulation/fluid/compressor'
import { stepMembrane } from './membrane'
import { stepSeparator } from '@/simulation/fluid/separator'
import { stepTrap } from '@/simulation/fluid/trap'
import { stepVent } from '@/simulation/fluid/vent'
import { stepElectrolyzer } from '@/simulation/production/electrolyzer'
import { getBuildingAt } from '@/world/grid'

export function updateDevices(game: GameState, dt: number, circuit?: Circuit) {
  // Pass 2c: Compressor, Regulator, Turbine, Heat Exchanger (2-pass symmetric), Gas Separator, Electrolyzer, Steam Trap, Vent
  let regulatorPowerChanged = false
  const thermalConduits = []
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b) continue

      if (b.type === 'compressor') {
        const previous = getBuildingPowerDemand(b)
        stepCompressor(game, x, y, b, dt)
        if (previous !== getBuildingPowerDemand(b)) regulatorPowerChanged = true
      } else if (b.type === 'regulator') {
        if (stepRegulator(game, x, y, b, dt)) regulatorPowerChanged = true
      } else if (b.type === 'turbine') {
        if (stepTurbine(game, x, y, b, dt)) regulatorPowerChanged = true
      } else if (b.type === 'cell') {
        if (stepCell(game, x, y, b, dt)) regulatorPowerChanged = true
      } else if (b.type === 'hydro_turbine') {
        if (stepHydro(game, x, y, b, dt, circuit?.wheels.get(b))) regulatorPowerChanged = true
      } else if (b.type === 'heat_exchanger' || b.type === 'heat_pipe') {
        thermalConduits.push({ x, y, b })
      } else if (b.type === 'membrane') {
        stepMembrane(game, x, y, b, dt)
      } else if (b.type === 'gas_sep') {
        stepSeparator(game, x, y, b, dt)
      } else if (b.type === 'electrolyzer') {
        const previous = getBuildingPowerDemand(b)
        stepElectrolyzer(game, x, y, b, dt)
        if (previous !== getBuildingPowerDemand(b)) regulatorPowerChanged = true
      } else if (b.type === 'vent') {
        stepVent(game, x, y, b, dt)
      } else if (b.type === 'steam_trap') {
        stepTrap(game, x, y, b, dt, circuit?.drains.get(b))
      }
    }
  }
  return { thermalConduits, regulatorPowerChanged }
}
