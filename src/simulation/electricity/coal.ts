import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { emitGas } from '../environment/media'
import { FUEL_SPECS } from '@/data/balance'
import { COAL_BURN_TIME } from '@/data/buildings'
import { recomputePowerGrid } from '@/simulation/electricity/power'

export function stepCoal(game: GameState, x: number, y: number, b: Building<'coal_gen'>, dt: number) {
  const wasBurning = b.burning
  if (!b.burning && b.fuelQueue.length > 0) {
    b.fuelQueue.shift()
    b.burning = true
    b.activeReactionId = 'coal_combustion'
    b.burnTimer = COAL_BURN_TIME
  }
  if (b.burning) {
    if (!b.activeReactionId) b.activeReactionId = 'coal_combustion'
    emitGas(
      game,
      x,
      y,
      { co2: 1 },
      (FUEL_SPECS.coal.co2PerUnit * Math.min(dt, b.burnTimer)) / COAL_BURN_TIME,
      150,
    )
    b.burnTimer -= dt
    if (b.burnTimer <= 0) {
      if (b.fuelQueue.length > 0) {
        b.fuelQueue.shift()
        b.burnTimer = COAL_BURN_TIME
        b.burning = true
      } else {
        b.burning = false
        b.activeReactionId = null
        b.burnTimer = 0
      }
    }
  }
  if (wasBurning !== b.burning) {
    recomputePowerGrid(game)
    game.emit({ type: 'hud' })
  }
}
