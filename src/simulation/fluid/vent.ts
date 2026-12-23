import { isContainer } from '@/buildings/guards'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY, VENT_RATE_SLS } from '@/data/balance'
import { isPortClosed } from '@/buildings/masks'
import { filterTankPortFluidMap } from '@/buildings/ports'
import {
  getGasTotal,
  getFluidTotal,
  getPhaseSubMap,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { emitGas } from '../environment/media'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, inBounds } from '@/world/grid'

export function stepVent(game: GameState, x: number, y: number, b: Building<'vent'>, dt: number) {
  let vented = 0,
    blocked = false
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny) || isPortClosed(b, d)) continue
    const nb = getBuildingAt(game, nx, ny)
    if (!nb || !isContainer(nb)) continue
    const out = (d + 2) % 4
    if (isPortClosed(nb, out) || (nb.type === 'valve' && (!nb.open || nb.dir !== out))) continue
    const source = nb.held && getGasTotal(nb.held) ? nb.held : nb.fluids
    const gases = getPhaseSubMap(filterTankPortFluidMap(game, nx, ny, nb, nb, out, source), 'gas')
    const tot = getFluidTotal(gases)
    if (tot > 0.01) {
      const take = emitGas(game, x, y, gases, Math.min(tot, VENT_RATE_SLS * dt), nb.temp)
      if (take + 1e-7 < Math.min(tot, VENT_RATE_SLS * dt)) blocked = true
      if (!take) continue
      const frac = take / tot
      for (const [k, amount] of Object.entries(gases)) {
        const left = amount - amount * frac
        if (left < 1e-8) delete source[k]
        else source[k] = left
      }
      syncLegacyFluidFields(nb)
      vented += take
    }
  }
  if (vented > 1e-5) {
    b.venting = true
    b.ventRate += dt > 1e-5 ? vented / dt : 0
  }
  recordBuildingWork(b, dt, b.venting, blocked ? '排气背压高' : b.venting ? '排气中' : '待机')
}
