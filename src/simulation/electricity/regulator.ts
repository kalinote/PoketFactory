import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { filterTankPortFluidMap } from '@/buildings/ports'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY, P_ATM_BAR, REGULATOR_MAX_KW } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import {
  getFluidMapKind,
  getFluidTotal,
  getPressureTier,
  getPrimaryFluidKey,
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
  let tag = '等待高压源'
  if (inBounds(ox, oy)) {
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
      if (sTot > 0.05 && dP > 0.3) {
        const rate =
          sKind === 'gas' ? Math.min(sTot * 0.5, dP * 180 * dt, 2000 * dt) : Math.min(sTot * 0.5, 45 * dt)
        let outTemp = src.temp ?? AMBIENT_TEMP
        if (sKind === 'gas') {
          const pInAbs = P_ATM_BAR + (src.pressure || 1)
          const pOutAbs = Math.max(P_ATM_BAR, P_ATM_BAR + dstP)
          const pKey = getPrimaryFluidKey(pullMap) || 'co2'
          const g = (FLUIDS[pKey] && FLUIDS[pKey].gamma) || 1.33
          outTemp = Math.max(-40, (outTemp + 273.15) * Math.pow(pOutAbs / pInAbs, (g - 1) / g) - 273.15)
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
            if (src.fluids[k] < 0.005) delete src.fluids[k]
          }
          if (!src.isDirect) syncLegacyFluidFields(src)
          working = true
          const flowPerSec = dt > 1e-5 ? moved / dt : 0
          newKW = Math.min(REGULATOR_MAX_KW, Math.max(1, Math.round(flowPerSec * dP * 0.0009)))
          tag = `膨胀发电 +${newKW}kW`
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
  b.genKW = newKW
  if (Math.round(newKW) !== prevKW) regulatorPowerChanged = true
  recordBuildingWork(b, dt, working, tag)
  return regulatorPowerChanged
}
