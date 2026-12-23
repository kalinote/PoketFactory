import { occupiedLevels } from '@/world/space/levels'
import type { GameState } from '@/core/types/game'
import { SOLAR_OUTPUT } from '@/data/buildings'

export const SOLAR_GOAL_CAP = 100

// Keep grid production and mission credit separate. Only count networks
// serving machine loads at full power, with one solar allowance per factory.
export function getMissionPower(game: GameState) {
  let supply = 0
  let load = 0
  let solar = 0
  let turbine = 0
  let cell = 0
  for (const level of occupiedLevels(game.world))
    for (const net of level.powerState.networks) {
      if (net.baseDemand <= 0 || net.ratio < 1) continue
      supply += net.supply
      load += net.baseDemand
      for (const { b } of net.nodes) {
        if (b.type === 'solar') solar += SOLAR_OUTPUT
        if (b.type === 'turbine' || b.type === 'hydro_turbine') turbine += b.genKW || 0
        if (b.type === 'cell') cell += b.legacy ? b.genKW : Math.min(b.genKW, b.energy?.usedKW ?? 0)
      }
    }
  return { supply: supply - Math.max(0, solar - SOLAR_GOAL_CAP), load, turbine, cell }
}
