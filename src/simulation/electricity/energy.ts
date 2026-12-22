import type { Building, EnergyReading } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { POWER_DEMAND } from '@/data/buildings'
import { addEnvHeat, coolAndEmitEnvHeat } from '../environment/temperature'
import { HEAT_TO_KW } from '@/data/balance'
import { beginThermalStep } from '../thermal/process'

export function settleEnergy(
  game: GameState,
  x: number,
  y: number,
  b: Building,
  dt: number,
  reading: Partial<EnergyReading>,
) {
  const energy: EnergyReading = { generationKW: 0, heatKW: 0, drawKW: 0, workKW: 0, products: {}, ...reading }
  b.energy = energy
  if (b.type === 'coal_gen' || b.type === 'cell') {
    const coal = b.type === 'coal_gen'
    const r = beginThermalStep(b, coal ? 300 : 240)
    const before = b.temp
    const cooled = coolAndEmitEnvHeat(game, x, y, b.temp, dt, coal ? 0.025 : 0.035, 0.22)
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
  const rated = POWER_DEMAND[b.type] ?? 0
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
) {
  const rated = POWER_DEMAND[b.type] ?? 0
  const ratio = motorRatio(game, b)
  const drawKW = rated * Math.max(0, Math.min(load, ratio, 1))
  const requestKW = ratio > 0 ? Math.min(rated, Math.max(0, Math.ceil(drawKW / ratio - 1e-8))) : rated
  const workKW = drawKW * (b.type === 'compressor' ? 0.85 : 0.8)
  settleEnergy(game, x, y, b, dt, { drawKW, workKW, heatKW: drawKW - workKW, requestKW, products })
}

export function generateFromWork(
  game: GameState,
  x: number,
  y: number,
  b: Building<'regulator' | 'turbine' | 'hydro_turbine'>,
  dt: number,
  output: number,
) {
  const efficiency = b.type === 'hydro_turbine' ? 0.9 : 0.85
  const workKW = output / efficiency
  b.genKW = output
  settleEnergy(game, x, y, b, dt, { workKW, generationKW: output, heatKW: workKW - output })
}
