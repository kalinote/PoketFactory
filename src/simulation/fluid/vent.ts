import { trackRate } from './meter'
import { rotate } from '@/core/directions'
import { portLayer, sampleAir } from '../environment/air'
import { isContainer } from '@/buildings/guards'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { VENT_RATE_SLS } from '@/data/balance'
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
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'

export function stepVent(game: GameState, x: number, y: number, b: Building<'vent'>, dt: number) {
  if (game.world.space.enabled && sampleAir(game, x, y, portLayer(game, x, y)).volumeL <= 1e-8) {
    b.venting = false
    b.ventRate = 0
    b.flowWarning = '出口已淹没，请将排气口接到有气相空间的高度'
    recordBuildingWork(b, dt, false, '排气口被淹')
    return
  }
  let vented = 0,
    blocked = false
  for (const d of DIRECTIONS) {
    if (isPortClosed(b, d)) continue
    const src = resolveFluidSourceAcrossBridge(game, x, y, d)
    if (!src) continue
    const { x: nx, y: ny, b: nb, portObj } = src
    if (!nb || !isContainer(nb)) continue
    const out = rotate(d, 2)
    const source = nb.held && getGasTotal(nb.held) ? nb.held : nb.fluids
    const gases = getPhaseSubMap(filterTankPortFluidMap(game, nx, ny, nb, portObj, out, source), 'gas')
    const tot = getFluidTotal(gases)
    if (nb.head && nb.held === source && !nb.head.purge) {
      b.flowWarning = '负压进气 · 先开泵灌注，再封住高点'
      continue
    }
    if (tot > (nb.head ? 1e-7 : 0.01)) {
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
      trackRate(nb, out, take / dt, true)
      vented += take
    }
  }
  if (vented > 1e-5) {
    b.venting = true
    b.ventRate += dt > 1e-5 ? vented / dt : 0
  }
  recordBuildingWork(b, dt, b.venting, blocked ? '排气背压高' : b.venting ? '排气中' : '待机')
}
