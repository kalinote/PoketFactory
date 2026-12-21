import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer } from '@/buildings/guards'
import { isTankPortFluidAllowed } from '@/buildings/ports'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY, STEAM_TRAP_RATE_LS } from '@/data/balance'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import { getFluidMapKind, getPressureTier, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, inBounds } from '@/world/grid'

export function stepTrap(game: GameState, x: number, y: number, b: Building<'steam_trap'>, dt: number) {
  // Automatically drains condensed liquid water from adjacent low-P pipes out b.dir to prevent steam liquid-lock
  const ox = x + DX[b.dir],
    oy = y + DY[b.dir]
  const dst = inBounds(ox, oy) ? getBuildingAt(game, ox, oy) : null
  let drained = 0
  for (const d of DIRECTIONS) {
    if (d === b.dir) continue
    const trapSrc = resolveFluidSourceAcrossBridge(game, x, y, d)
    if (!trapSrc) continue
    const src = trapSrc.b
    if (!src || !isContainer(src) || getPressureTier(src.type) !== 'low') continue
    const sTot = syncLegacyFluidFields(src)
    if (
      sTot > 0.005 &&
      getFluidMapKind(src.fluids) === 'liquid' &&
      (src.fluids.water || 0) > 0.005 &&
      isTankPortFluidAllowed(game, trapSrc.x, trapSrc.y, src, trapSrc.portObj, (d + 2) % 4, 'water')
    ) {
      const takeW = Math.min(src.fluids.water ?? 0, STEAM_TRAP_RATE_LS * dt)
      let moved = 0
      if (!dst || dst.type === 'vent') {
        moved = takeW
        if (dst && dst.type === 'vent') dst.venting = true
      } else if (isContainer(dst) && getPressureTier(dst.type) === 'low') {
        const okV = dst.type !== 'valve' || (dst.open && dst.dir === b.dir)
        if (okV) {
          moved = mixFluidMapInto(dst, { water: takeW }, takeW, src.temp ?? AMBIENT_TEMP)
        }
      }
      if (moved > 1e-5) {
        src.fluids.water = Math.max(0, (src.fluids.water ?? 0) - moved)
        if (src.fluids.water < 0.005) delete src.fluids.water
        syncLegacyFluidFields(src)
        drained += moved
      }
    }
  }
  b.draining = drained > 1e-5
  b.lastDrainLS = dt > 1e-5 ? drained / dt : 0
  recordBuildingWork(b, dt, b.draining, b.draining ? `疏水中 (${b.lastDrainLS.toFixed(1)}L/s)` : '待机监控')
}
