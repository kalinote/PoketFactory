import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { emitGas } from '../environment/media'
import { FUEL_SPECS } from '@/data/balance'
import { COAL_BURN_TIME, COAL_GEN_OUTPUT } from '@/data/buildings'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { settleEnergy } from './energy'

export function stepCoal(game: GameState, x: number, y: number, b: Building<'coal_gen'>, dt: number) {
  const previous = b.energy?.generationKW ?? (b.burning ? COAL_GEN_OUTPUT : 0)
  let burn = 0
  while (burn < dt) {
    if (b.burnTimer <= 0) {
      if (!b.fuelQueue.length) break
      b.fuelQueue.shift()
      b.burnTimer = COAL_BURN_TIME
    }
    const step = Math.min(dt - burn, b.burnTimer)
    b.burnTimer -= step
    if (b.burnTimer < 1e-9) b.burnTimer = 0
    burn += step
  }
  b.burning = b.burnTimer > 0
  b.activeReactionId = burn ? 'coal_combustion' : null
  const load = dt > 0 ? burn / dt : 0
  const generationKW = COAL_GEN_OUTPUT * load
  const co2 = (FUEL_SPECS.coal.co2PerUnit * load) / COAL_BURN_TIME
  if (co2 > 0) emitGas(game, x, y, { co2: 1 }, co2 * dt, 150)
  settleEnergy(game, x, y, b, dt, { generationKW, heatKW: 110 * load, products: co2 ? { co2 } : {} })
  if (Math.round(previous) !== Math.round(generationKW)) {
    recomputePowerGrid(game)
    game.emit({ type: 'hud' })
  }
}
