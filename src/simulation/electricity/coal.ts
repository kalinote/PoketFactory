import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { emitGas } from '../environment/media'
import { fireboxes } from '@/data/components'
import { draftFirebox } from '../environment/firebox'
import { fuelFor } from '../chemistry/combustion'
import { addStock } from '../chemistry/inventory'
import { getFluidTotal } from '../fluid/properties'
import { recomputePowerGrid } from './power'
import { settleEnergy } from './energy'

export function stepCoal(game: GameState, x: number, y: number, b: Building<'coal_gen'>, dt: number) {
  const box = fireboxes.coal_gen
  const previous = b.energy?.generationKW ?? (b.burning ? box.ratedKW : 0)
  const products: Amounts = {}
  let elapsed = 0,
    generation = 0,
    loss = 0
  b.activeReactionId = null
  while (elapsed < dt) {
    if (b.burnTimer <= 0) {
      const key = b.fuelQueue[0]
      const fresh = fuelFor(key)
      if (!fresh || !key) break
      b.activeFuelId = b.fuelQueue.shift()
      b.burnTimer = fresh.burnTime / box.airflow
    }
    const fuel = fuelFor(b.activeFuelId ?? 'coal') // pre-v7 burning fuel was implicit
    if (!fuel) break
    const burn = draftFirebox(game, x, y, b, fuel, box.airflow, dt - elapsed, box.flueC)
    emitGas(game, x, y, burn.gases, getFluidTotal(burn.gases), box.flueC)
    if (!burn.seconds) break
    b.activeReactionId = fuel.reaction
    const electrical = Math.min(box.ratedKW * burn.seconds, burn.energy * box.efficiency)
    generation += electrical
    loss += burn.energy - electrical
    addStock(products, burn.gases, 1 / dt)
    elapsed += burn.seconds
    b.burnTimer = burn.remaining < 1e-9 ? 0 : burn.remaining
    if (burn.supply < 1) break
  }
  b.burning = b.burnTimer > 0
  if (!b.burning) b.activeFuelId = null
  const generationKW = dt > 0 ? generation / dt : 0
  settleEnergy(game, x, y, b, dt, { generationKW, heatKW: dt > 0 ? loss / dt : 0, products })
  if (Math.abs(previous - generationKW) > 1e-6) {
    recomputePowerGrid(game)
    game.emit({ type: 'hud' })
  }
}
