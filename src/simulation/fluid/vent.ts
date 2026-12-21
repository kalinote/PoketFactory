import { isContainer } from '@/buildings/guards'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY, VENT_RATE_SLS } from '@/data/balance'
import { getFluidMapKind, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, inBounds } from '@/world/grid'

export function stepVent(game: GameState, x: number, y: number, b: Building<'vent'>, dt: number) {
  let vented = 0
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = getBuildingAt(game, nx, ny)
    if (!nb || !isContainer(nb)) continue
    const tot = syncLegacyFluidFields(nb)
    if (tot > 0.01 && getFluidMapKind(nb.fluids) === 'gas') {
      const take = Math.min(tot, VENT_RATE_SLS * dt)
      const frac = take / tot
      for (const [k, amount] of Object.entries(nb.fluids)) {
        const left = amount - amount * frac
        if (left < 0.005) delete nb.fluids[k]
        else nb.fluids[k] = left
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
