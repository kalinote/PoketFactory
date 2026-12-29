import { isStopped } from '@/buildings/kinds'
import { trackRate } from './meter'
import { rotate } from '@/core/directions'
import { blocksPlanar } from '@/world/space/geometry'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY, STEAM_TRAP_RATE_LS, P_ATM_BAR } from '@/data/balance'
import { pushFluidToTarget } from './transfer'
import { outletState } from './stage'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import {
  getLiquidTotal,
  getFluidCap,
  getTankPortPressure,
  getPhaseSubMap,
  getPressureTier,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { recordBuildingWork } from '@/simulation/telemetry'
import { hydraulic, mobility, liquidHead } from './liquids'
import { dischargePoint, returnWater } from '../environment/media'
import { getBuildingAt, inBounds } from '@/world/grid'

export function stepTrap(
  game: GameState,
  x: number,
  y: number,
  b: Building<'steam_trap'>,
  dt: number,
  supplied?: number,
) {
  if (isPortClosed(b, b.dir) || isStopped(b)) {
    b.draining = false
    b.lastDrainLS = 0
    recordBuildingWork(
      b,
      dt,
      false,
      isPortClosed(b, b.dir) ? '出口已关闭' : b.control && !b.control.manual ? '自动停排' : '手动停机',
    )
    return
  }
  // Automatically drains condensate from adjacent low-P pipes out b.dir to prevent steam liquid-lock
  const ox = x + DX[b.dir],
    oy = y + DY[b.dir]
  const dst = inBounds(ox, oy) ? getBuildingAt(game, ox, oy) : null
  const blocked = blocksPlanar(game.world, ox, oy, b.dir)
  const point = blocked ? undefined : dischargePoint(game, ox, oy)
  b.flowWarning = undefined
  const { destination } = outletState(game, x, y, b.dir)
  let drained = (supplied ?? 0) * dt
  function drain(source: Amounts, liquids: Amounts, temp: number, gauge: number) {
    if (blocked) {
      b.flowWarning = '出口被墙面或线路阻挡'
      return
    }
    const total = getLiquidTotal(liquids)
    if (!total) return
    const take = Math.min(total, STEAM_TRAP_RATE_LS * dt - drained)
    if (take <= 0) return
    let moved = 0
    if (point) {
      const dp = gauge + P_ATM_BAR - point.head
      const available = point.legacy
        ? take
        : Math.min(take, Math.max(0, dp) * 600 * mobility(hydraulic(liquids).viscosity) * dt)
      moved = returnWater(game, ox, oy, liquids, available, temp, gauge, point)
      if (!moved) {
        b.flowWarning = '出口背压过高或已满，请降低水位或打开通气口'
        return
      }
      if (available < take - 1e-7) b.flowWarning = '出口背压过高，排量下降'
    } else if (!b.legacy) {
      if (destination?.type !== 'steam_trap' && !(isContainer(destination) && destination.fluids === source))
        moved = pushFluidToTarget(game, ox, oy, b.dir, liquids, take, temp)
    } else if (!game.world.space.enabled && (!dst || dst.type === 'vent')) {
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
      b.flowWarning = '积液未排出，请将箭头对准水池、普通储罐或低压管'
      return
    }
    for (const [key, amount] of Object.entries(liquids)) {
      const left = amount * (1 - moved / total)
      if (left <= 0) delete source[key]
      else source[key] = left
    }
    drained += moved
  }
  if (b.inFluids)
    drain(
      b.inFluids,
      getPhaseSubMap(b.inFluids, 'liquid'),
      b.inTemp ?? AMBIENT_TEMP,
      b.inPress ?? liquidHead(b.inFluids),
    )
  for (const d of DIRECTIONS) {
    if (d === b.dir || isPortClosed(b, d)) continue
    const trapSrc = resolveFluidSourceAcrossBridge(game, x, y, d)
    if (!trapSrc) continue
    const src = trapSrc.b
    if (
      !src ||
      !isContainer(src) ||
      (supplied !== undefined && src.head) ||
      getPressureTier(src.type) !== 'low'
    )
      continue
    const out = rotate(d, 2)
    if (isPortClosed(trapSrc.portObj ?? src, out) || (src.type === 'valve' && (!src.open || src.dir !== out)))
      continue
    const source = src.held && getLiquidTotal(src.held) ? src.held : src.fluids
    const selected = filterTankPortFluidMap(game, trapSrc.x, trapSrc.y, src, trapSrc.portObj, out, source)
    // Direct loads can precede the first pressure update. Use the same
    // incompressible fill gauge until a live pressure has been sampled.
    const gauge = isTankBuilding(src)
      ? getTankPortPressure(src, out, trapSrc.portObj)
      : src.pressure || (!src.volL ? 1.5 * Math.min(1, getLiquidTotal(source) / getFluidCap(src.type)) : 0)
    const before = drained
    drain(source, getPhaseSubMap(selected, 'liquid'), src.temp, gauge)
    trackRate(src, out, (drained - before) / dt)
    syncLegacyFluidFields(src)
  }
  b.draining = drained > 1e-5
  b.lastDrainLS = dt > 1e-5 ? drained / dt : 0
  if (b.lastDrainLS >= STEAM_TRAP_RATE_LS - 1e-6)
    b.flowWarning = '出口限流 · 额定 ' + STEAM_TRAP_RATE_LS + ' L/s'
  recordBuildingWork(
    b,
    dt,
    b.draining,
    b.draining
      ? `${point ? '回排水域' : '排液中'} (${b.lastDrainLS.toFixed(1)}L/s)`
      : (b.flowWarning ?? '待机监控'),
  )
}
