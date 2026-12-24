import { cellId } from '@/world/space/geometry'
import { hasJoint } from '@/world/space/lines'
import { retainedVolume } from '@/simulation/fluid/solids'
import type { Container, Tank } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { gasPressure } from '../thermal/physics'
import { AMBIENT_TEMP, P_ATM_BAR, PIPE_FILL_BAR } from '@/data/balance'
import { exchangeLine } from '../thermal/immersion'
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
    const s = game.world.space
    const id = cellId(x, y, game.world.level)
    if (s.liquids.has(id) || s.deposits.has(id) || hasJoint(s, id)) exchangeLine(game, x, y, b, dt)
    else b.wallKW = 0
    b.lastPhaseEvent = undefined
    b.fluids = {}
    b.volL = 0
    b.fluidType = null
    b.pressure = 0
    return
  }
  exchangeLine(game, x, y, b, dt)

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
    const gauge = fill * PIPE_FILL_BAR
    // A sub-centibar film still has a measurable outlet head. Rounding
    // to the display precision here would strand it behind a dry outlet.
    b.pressure = game.world.space.enabled ? gauge : +gauge.toFixed(2)
  }
}
