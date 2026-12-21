import { AMBIENT_TEMP, DX, DY, P_ATM_BAR } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { getDirectIntakeProxy, pushFluidToTarget } from '@/simulation/fluid/transfer'
import {
  getFluidMapKind,
  getFluidTotal,
  getPressureTier,
  getPrimaryFluidKey,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { inBounds } from '@/world/grid'
import { isFluidContainer } from '@/buildings/kinds'
import { isTank } from '@/buildings/tanks'
import { recordBuildingWork } from '@/simulation/telemetry'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'

export function stepCompressor(game, x, y, b, dt) {
  const pFactor = b.powered ? b.powerRatio : 0
  const inDir = (b.dir + 2) % 4
  const ix = x + DX[inDir],
    iy = y + DY[inDir]
  const ox = x + DX[b.dir],
    oy = y + DY[b.dir]
  let working = false
  let tag = !b.powered ? '未供电' : pFactor <= 0 ? '电网停电' : '等待低压源'
  if (pFactor > 0 && inBounds(ox, oy)) {
    const _srcRes = resolveFluidSourceAcrossBridge(game, x, y, inDir)
    const rawSrc = _srcRes ? _srcRes.b : null
    const src =
      rawSrc && isFluidContainer(rawSrc.type) && getPressureTier(rawSrc.type) === 'low'
        ? rawSrc
        : getDirectIntakeProxy(b)
    const dst = game.world.grid[oy][ox]
    if (src && dst) {
      if (!src.isDirect) syncLegacyFluidFields(src)
      const pullMap =
        !src.isDirect && _srcRes && isTank(src.type)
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
      if (sTot > 0.05 && sKind) {
        // Thermodynamics: incompressible liquid feedwater pumps cheaply (40 L/s), whereas gas compression is work-intensive (520 SL/s @ 30kW -> no perpetual motion!)
        const rate = sKind === 'gas' ? 520 * dt * pFactor : 40 * dt * pFactor
        const toSend = Math.min(sTot * 0.6, rate)
        let outTemp = src.temp ?? AMBIENT_TEMP
        if (sKind === 'gas') {
          const pInAbs = P_ATM_BAR + (src.pressure || 0)
          const pOutAbs = Math.max(pInAbs, P_ATM_BAR + (dst.pressure || 12))
          const pKey = getPrimaryFluidKey(pullMap) || 'co2'
          const g = (FLUIDS[pKey] && FLUIDS[pKey].gamma) || 1.33
          outTemp = Math.min(
            260,
            (outTemp + 273.15) * Math.pow(Math.min(5, pOutAbs / pInAbs), (g - 1) / g) - 273.15,
          )
        }
        const moved = pushFluidToTarget(
          game,
          ox,
          oy,
          b.dir,
          pullMap,
          toSend,
          outTemp,
          'high',
          Math.max(15, (src.pressure || 2) * 5),
        )
        if (moved > 1e-5) {
          const frac = Math.min(1, moved / sTot)
          for (const k of Object.keys(pullMap)) {
            src.fluids[k] = Math.max(0, (src.fluids[k] || 0) - pullMap[k] * frac)
            if (src.fluids[k] < 0.005) delete src.fluids[k]
          }
          if (!src.isDirect) syncLegacyFluidFields(src)
          working = true
          tag = pFactor < 1 ? '电力不足' : '增压中'
        } else {
          tag = '高压出口未接或已满'
        }
      }
    } else {
      tag = '需后接低压源/前接高压设备'
    }
  }
  recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag)
}
