import { crossesPanel } from '@/world/space/geometry'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY, STEAM_TRAP_RATE_LS } from '@/data/balance'
import { pushFluidToTarget } from './transfer'
import { outletState } from './stage'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import {
  getLiquidTotal,
  getPhaseSubMap,
  getPressureTier,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { recordBuildingWork } from '@/simulation/telemetry'
import { returnWater } from '../environment/media'
import { getBuildingAt, getObstacle, inBounds } from '@/world/grid'

export function stepTrap(game: GameState, x: number, y: number, b: Building<'steam_trap'>, dt: number) {
  if (isPortClosed(b, b.dir) || (b.control && !b.control.running)) {
    b.draining = false
    b.lastDrainLS = 0
    recordBuildingWork(b, dt, false, '自动停排')
    return
  }
  // Automatically drains condensate from adjacent low-P pipes out b.dir to prevent steam liquid-lock
  const ox = x + DX[b.dir],
    oy = y + DY[b.dir]
  const dst = inBounds(ox, oy) ? getBuildingAt(game, ox, oy) : null
  const lake = inBounds(ox, oy) && getObstacle(game, ox, oy) === 'water'
  const { destination } = outletState(game, x, y, b.dir)
  let drained = 0
  function drain(source: Amounts, liquids: Amounts, temp: number) {
    if (crossesPanel(game.world, ox, oy, b.dir)) return
    const total = getLiquidTotal(liquids)
    if (!total) return
    const take = Math.min(total, STEAM_TRAP_RATE_LS * dt - drained)
    if (take <= 0) return
    let moved = 0
    if (lake) moved = returnWater(game, ox, oy, liquids, take, temp)
    else if (!b.legacy) {
      if (destination?.type !== 'steam_trap' && !(isContainer(destination) && destination.fluids === source))
        moved = pushFluidToTarget(game, ox, oy, b.dir, liquids, take, temp)
    } else if (!dst || dst.type === 'vent') {
      moved = take
      if (dst) dst.venting = true
    } else if (
      isContainer(dst) &&
      getPressureTier(dst.type) === 'low' &&
      !isPortClosed(dst, (b.dir + 2) % 4)
    ) {
      if (dst.type !== 'valve' || (dst.open && dst.dir === b.dir))
        moved = mixFluidMapInto(dst, liquids, take, temp)
    }
    if (!moved) {
      b.flowWarning = '凝液积压，请接低压回液管、储罐或可接收的水域'
      return
    }
    for (const [key, amount] of Object.entries(liquids)) {
      const left = amount * (1 - moved / total)
      if (left < 1e-8) delete source[key]
      else source[key] = left
    }
    drained += moved
  }
  if (b.inFluids) drain(b.inFluids, getPhaseSubMap(b.inFluids, 'liquid'), b.inTemp ?? AMBIENT_TEMP)
  for (const d of DIRECTIONS) {
    if (d === b.dir || isPortClosed(b, d)) continue
    const trapSrc = resolveFluidSourceAcrossBridge(game, x, y, d)
    if (!trapSrc) continue
    const src = trapSrc.b
    if (!src || !isContainer(src) || getPressureTier(src.type) !== 'low') continue
    const out = (d + 2) % 4
    if (isPortClosed(trapSrc.portObj ?? src, out) || (src.type === 'valve' && (!src.open || src.dir !== out)))
      continue
    const source = src.held && getLiquidTotal(src.held) ? src.held : src.fluids
    const selected = filterTankPortFluidMap(game, trapSrc.x, trapSrc.y, src, trapSrc.portObj, out, source)
    drain(source, getPhaseSubMap(selected, 'liquid'), src.temp)
    syncLegacyFluidFields(src)
  }
  b.draining = drained > 1e-5
  b.lastDrainLS = dt > 1e-5 ? drained / dt : 0
  recordBuildingWork(
    b,
    dt,
    b.draining,
    b.draining
      ? `${lake ? '回排水域' : '疏水中'} (${b.lastDrainLS.toFixed(1)}L/s)`
      : (b.flowWarning ?? '待机监控'),
  )
}
