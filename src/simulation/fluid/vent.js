import { DX, DY, VENT_RATE_SLS } from '@/data/balance'
import { getFluidMapKind, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { inBounds } from '@/world/grid'
import { isFluidContainer } from '@/buildings/kinds'
import { recordBuildingWork } from '@/simulation/telemetry'

export function stepVent(game, x, y, b, dt) {
  let vented = 0
  for (let d = 0; d < 4; d++) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = game.world.grid[ny][nx]
    if (!nb || !isFluidContainer(nb.type)) continue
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
