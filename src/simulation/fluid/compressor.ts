import { motorLoad, motorRatio } from '../electricity/energy'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { filterTankPortFluidMap } from '@/buildings/ports'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY, P_ATM_BAR } from '@/data/balance'
import {
  getFluidMapKind,
  getFluidTotal,
  getPressureTier,
  gasResponse,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { getDirectIntakeProxy, pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, inBounds } from '@/world/grid'

export function stepCompressor(game: GameState, x: number, y: number, b: Building<'compressor'>, dt: number) {
  b.stream = undefined
  if (b.control && !b.control.running) {
    motorLoad(game, x, y, b, dt, 0)
    recordBuildingWork(b, dt, false, '自动停机')
    return
  }
  const pFactor = motorRatio(game, b)
  const inDir = (b.dir + 2) % 4
  const ox = x + DX[b.dir],
    oy = y + DY[b.dir]
  let working = false
  let tag = !b.powered ? '未供电' : pFactor <= 0 ? '电网停电' : '等待低压源'
  if (pFactor > 0 && inBounds(ox, oy)) {
    const _srcRes = resolveFluidSourceAcrossBridge(game, x, y, inDir)
    const rawSrc = _srcRes ? _srcRes.b : null
    const src =
      rawSrc && isContainer(rawSrc) && getPressureTier(rawSrc.type) === 'low'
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
      if (sTot > 0.05 && sKind) {
        // Thermodynamics: incompressible liquid feedwater pumps cheaply (40 L/s), whereas gas compression is work-intensive (520 SL/s @ 30kW -> no perpetual motion!)
        const rate = sKind === 'gas' ? 520 * dt * pFactor : 40 * dt * pFactor
        const toSend = Math.min(sTot * 0.6, rate)
        let outTemp = src.temp ?? AMBIENT_TEMP
        if (sKind === 'gas') {
          const pInAbs = P_ATM_BAR + (src.pressure || 0)
          const pOutAbs = Math.max(pInAbs, P_ATM_BAR + (('pressure' in dst && dst.pressure) || 12))
          const exponent = gasResponse(pullMap, sTot)
          outTemp = Math.min(
            260,
            (outTemp + 273.15) * Math.pow(Math.min(5, pOutAbs / pInAbs), exponent) - 273.15,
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
          for (const [k, amount] of Object.entries(pullMap)) {
            src.fluids[k] = Math.max(0, (src.fluids[k] || 0) - amount * frac)
            if (src.fluids[k] < 1e-8) delete src.fluids[k]
          }
          if (!src.isDirect) syncLegacyFluidFields(src)
          b.stream = { flow: moved / dt, kind: sKind, inlet: src.temp, outlet: outTemp, dir: b.dir }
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
  motorLoad(game, x, y, b, dt, b.stream ? b.stream.flow / (b.stream.kind === 'gas' ? 520 : 40) : 0)
  recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag)
}
