import { retainedVolume } from '@/simulation/fluid/solids'
import type { Container, Tank } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { gasPressure } from '../thermal/physics'
import { AMBIENT_TEMP, P_ATM_BAR } from '@/data/balance'
import { vessels } from '@/data/vessels'
import { hasPerk } from '@/progression/contracts'
import { coolAndEmitEnvHeat } from '@/simulation/environment/temperature'
import { exchangePhases } from './phaseChange'
import { pipeCapacity } from '../thermal/process'
import {
  getFluidCap,
  getLiquidTotal,
  getGasTotal,
  getMaxBarForType,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'

export function updatePipePressure(
  game: GameState,
  x: number,
  y: number,
  b: Exclude<Container, Tank>,
  dt: number,
  tot: number,
) {
  if (!tot && !b.frozen && !b.held) {
    b.lastPhaseEvent = undefined
    b.fluids = {}
    b.volL = 0
    b.fluidType = null
    b.pressure = 0
    return
  }
  const spec = vessels[b.type]
  b.temp = coolAndEmitEnvHeat(
    game,
    x,
    y,
    b.temp,
    dt,
    Math.min(spec.cooling, hasPerk(game, 'hx_fins') ? 0.0225 : Infinity),
    spec.coupling,
  )

  exchangePhases(b, dt, pipeCapacity(b))
  const curTot = syncLegacyFluidFields(b)
  const free = Math.max(1, getFluidCap(b.type) - retainedVolume(b.frozen))
  const gas = getGasTotal(b.fluids) + getGasTotal(b.held ?? {})
  if (gas > 0) {
    const geoL = Math.max(1, free - getLiquidTotal(b.held ?? {}) - getLiquidTotal(b.fluids))
    const tK = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15)
    const pAbs = gasPressure(gas, geoL, tK - 273.15)
    const maxBar = getMaxBarForType(b.type)
    b.pressure = +Math.min(maxBar, Math.max(0.05, pAbs - P_ATM_BAR)).toFixed(2)
  } else {
    const fill = Math.min(1, curTot / free)
    b.pressure = +(fill * 1.5).toFixed(2)
  }
}
