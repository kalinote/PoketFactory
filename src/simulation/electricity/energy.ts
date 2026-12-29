import type { Building, EnergyReading } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { generators, motors, thermalCasings } from '@/data/components'
import { convertWork } from '../thermal/physics'
import { addEnvHeat, coolAndEmitEnvHeat } from '../environment/temperature'
import { HEAT_TO_KW } from '@/data/balance'
import { beginThermalStep } from '../thermal/process'

function hasCasing(b: Building): b is Building<keyof typeof thermalCasings> {
  return Object.hasOwn(thermalCasings, b.type)
}

export function settleEnergy(
  game: GameState,
  x: number,
  y: number,
  b: Building,
  dt: number,
  reading: Partial<EnergyReading>,
) {
  const energy: EnergyReading = { generationKW: 0, heatKW: 0, drawKW: 0, workKW: 0, products: {}, ...reading }
  const net = game.world.powerState.networks[b.netId]
  if (energy.generationKW > 0 && net) {
    energy.usedKW = net.supply > 0 ? energy.generationKW * Math.min(1, net.demand / net.supply) : 0
    energy.curtailedKW = energy.generationKW - energy.usedKW
  }
  b.energy = energy
  if (hasCasing(b)) {
    const casing = thermalCasings[b.type]
    const r = beginThermalStep(b, casing.capacity)
    const before = b.temp
    const cooled = coolAndEmitEnvHeat(game, x, y, b.temp, dt, casing.cooling, 0.22)
    b.temp = Math.min(3200, cooled + (energy.heatKW * dt) / (HEAT_TO_KW * r.capacity))
    if (dt > 0) {
      r.environment = (cooled - before) / dt
      r.reaction = (b.temp - cooled) / dt
    }
  } else if (energy.heatKW > 0) {
    // Caseless losses go directly into the tile's thermal reservoir.
    addEnvHeat(game, x, y, (energy.heatKW * dt) / (120 * HEAT_TO_KW))
  }
}

// Idle devices release their reservation. On restart, include the new
// load before consuming the first tick of power on a constrained network.
export function motorRatio(game: GameState, b: Building<'electrolyzer' | 'compressor'>) {
  if (!b.powered) return 0
  const net = game.world.powerState.networks[b.netId]
  const rated = motors[b.type].ratedKW
  if (!net || b.energy?.requestKW === undefined || b.energy.requestKW >= rated) return b.powerRatio
  return Math.min(b.powerRatio, net.supply / (net.demand + rated - b.energy.requestKW))
}

export function motorLoad(
  game: GameState,
  x: number,
  y: number,
  b: Building<'electrolyzer' | 'compressor'>,
  dt: number,
  load: number,
  products: EnergyReading['products'] = {},
  rejectedKW = 0,
) {
  const rated = motors[b.type].ratedKW
  const ratio = motorRatio(game, b)
  const drawKW = +(rated * Math.max(0, Math.min(load, ratio, 1))).toFixed(10)
  const requestKW = ratio > 0 ? Math.min(rated, Math.max(0, Math.ceil(drawKW / ratio - 1e-8))) : rated
  const workKW = Math.max(0, drawKW * motors[b.type].efficiency - rejectedKW)
  settleEnergy(game, x, y, b, dt, { drawKW, workKW, heatKW: drawKW - workKW, requestKW, products })
}

export function generateFromWork(
  game: GameState,
  x: number,
  y: number,
  b: Building<'regulator' | 'turbine' | 'hydro_turbine'>,
  dt: number,
  work: number,
  upgrade = 1,
  releasedHeat = 0,
) {
  const part = generators[b.type]
  const { rotorKW, ...energy } = convertWork(work, b.smoothKW ?? 0, dt, part, upgrade)
  // smoothKW is the mechanical rotor state. Keep fractional kW for
  // energy accounting and round only at the legacy grid interface.
  if (part.spinRate) b.smoothKW = rotorKW < 1e-6 ? 0 : rotorKW
  b.genKW =
    b.type === 'hydro_turbine'
      ? b.smoothKW === 0
        ? 0
        : energy.generationKW
      : part.spinRate
        ? Math.round(energy.generationKW)
        : energy.generationKW
  settleEnergy(game, x, y, b, dt, { ...energy, heatKW: energy.heatKW + releasedHeat })
}
