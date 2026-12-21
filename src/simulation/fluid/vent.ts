import { isContainer } from '@/buildings/guards'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY, VENT_RATE_SLS } from '@/data/balance'
import { getFluidMapKind, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { recordBuildingWork } from '@/simulation/telemetry'
import { inBounds } from '@/world/grid'

export function stepVent(game: GameState, x: number, y: number, b: Building<'vent'>, dt: number) {
  let vented = 0
  for (let d = 0; d < 4; d++) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = game.world.grid[ny][nx]
    if (!nb || !isContainer(nb)) continue
    const tot = syncLegacyFluidFields(nb)
    if (tot > 0.01 && getFluidMapKind(nb.fluids) === 'gas') {
      const take = Math.min(tot, VENT_RATE_SLS * dt)
      const frac = take / tot
      for (const k of Object.keys(nb.fluids)) {
        nb.fluids[k] -= nb.fluids[k] * frac
        if (nb.fluids[k] < 0.005) delete nb.fluids[k]
      }
      syncLegacyFluidFields(nb)
      vented += take
    }
  }
  if (vented > 1e-5) {
    b.venting = true
    b.ventRate = dt > 1e-5 ? vented / dt : 0
  }
  recordBuildingWork(b, dt, b.venting, b.venting ? '排气中' : '待机')
}
