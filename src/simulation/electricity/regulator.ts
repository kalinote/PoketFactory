import { generateFromWork } from './energy'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { filterTankPortFluidMap } from '@/buildings/ports'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY, P_ATM_BAR, REGULATOR_MAX_KW } from '@/data/balance'
import {
  gasResponse,
  getFluidMapKind,
  getFluidTotal,
  getPressureTier,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { getDirectIntakeProxy, pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, inBounds } from '@/world/grid'

export function stepRegulator(game: GameState, x: number, y: number, b: Building<'regulator'>, dt: number) {
  let regulatorPowerChanged = false
  const inDir = (b.dir + 2) % 4
  const ox = x + DX[b.dir],
    oy = y + DY[b.dir]
  const prevKW = Math.round(b.genKW || 0)
  let working = false
  let newKW = 0
  b.stream = undefined
  let tag = '等待高压源'
  if (b.control && !b.control.running) tag = '自动关闭'
  else if (inBounds(ox, oy)) {
    const _srcRes = resolveFluidSourceAcrossBridge(game, x, y, inDir)
    const rawSrc = _srcRes ? _srcRes.b : null
    const src =
      rawSrc && isContainer(rawSrc) && getPressureTier(rawSrc.type) === 'high'
        ? rawSrc
        : getDirectIntakeProxy(b)
    const dst = getBuildingAt(game, ox, oy)
    if (src && dst) {
      if (!src.isDirect) syncLegacyFluidFields(src)
      const pullMap =
        !src.isDirect && _srcRes && isTankBuilding(src)
          ? filterTankPortFluidMap(
              game,
              _srcRes.x,
              _srcRes.y,
              src,
              _srcRes.portObj,
              (inDir + 2) % 4,
              src.fluids,
            )
          : src.fluids
      const sTot = getFluidTotal(pullMap)
      const sKind = getFluidMapKind(pullMap)
      const dstP = isContainer(dst) ? dst.pressure || 0 : 0
      const dP = (src.pressure || 0) - dstP
      if (sKind && sTot > 0.05 && dP > 0.3) {
        const rate =
          sKind === 'gas' ? Math.min(sTot * 0.5, dP * 180 * dt, 2000 * dt) : Math.min(sTot * 0.5, 45 * dt)
        let outTemp = src.temp ?? AMBIENT_TEMP
        if (sKind === 'gas') {
          const pInAbs = P_ATM_BAR + (src.pressure || 1)
          const pOutAbs = Math.max(P_ATM_BAR, P_ATM_BAR + dstP)
          // Throttling dissipates pressure without shaft work. A work-producing
          // expander instead follows the mixture's adiabatic temperature drop.
          const response = gasResponse(pullMap, sTot, b.throttle)
          outTemp = Math.max(
            // Preserve the expander's gameplay floor without heating a colder inlet.
            b.throttle ? -273 : Math.min(outTemp, -40),
            b.throttle
              ? outTemp - dP * response
              : (outTemp + 273.15) * Math.pow(pOutAbs / pInAbs, response) - 273.15,
          )
        }
        const moved = pushFluidToTarget(
          game,
          ox,
          oy,
          b.dir,
          pullMap,
          rate,
          outTemp,
          'low',
          Math.max(1.0, (src.pressure || 2) * 0.2),
        )
        if (moved > 1e-5) {
          const frac = Math.min(1, moved / sTot)
          for (const [k, amount] of Object.entries(pullMap)) {
            src.fluids[k] = Math.max(0, (src.fluids[k] || 0) - amount * frac)
            if (src.fluids[k] < 1e-8) delete src.fluids[k]
          }
          if (!src.isDirect) syncLegacyFluidFields(src)
          working = true
          const flowPerSec = dt > 1e-5 ? moved / dt : 0
          b.stream = { flow: flowPerSec, kind: sKind, dir: b.dir, inlet: src.temp, outlet: outTemp }
          if (b.throttle) tag = '节流降压'
          else {
            newKW = Math.min(REGULATOR_MAX_KW, Math.max(1, Math.round(flowPerSec * dP * 0.0009)))
            tag = `膨胀发电 +${newKW}kW`
          }
        } else {
          tag = '低压出口未接或已满'
        }
      } else {
        tag = '压差不足'
      }
    } else {
      tag = '需后接高压源/前接低压设备'
    }
  }
  // Ignore startup transients. A warm outlet is only a warning for cooling use.
  b.warmSeconds =
    !b.throttle && b.stream?.kind === 'gas' && b.stream.outlet > AMBIENT_TEMP + 2
      ? Math.min(5, (b.warmSeconds ?? 0) + dt)
      : 0
  generateFromWork(game, x, y, b, dt, newKW)
  if (Math.round(newKW) !== prevKW) regulatorPowerChanged = true
  recordBuildingWork(b, dt, working, tag)
  return regulatorPowerChanged
}
