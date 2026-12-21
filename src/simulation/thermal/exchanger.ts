import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { filterTankPortFluidMap, isHxFluidOpen } from '@/buildings/ports'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, HX_AIR_EXCHANGE_K, PIPE_CAP_L, VENT_RATE_SLS } from '@/data/balance'
import { getPipeThermalFlowFactor } from '@/simulation/chemistry/remelt'
import { getEnvTemp, getEnvWindSpeed, getTileThermalCap } from '@/simulation/environment/temperature'
import {
  ensureFluidsMap,
  getFluidCap,
  getFluidMapKind,
  getFluidTotal,
  getGasCapSL,
  getPhaseSubMap,
  getPressureTier,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { inBounds } from '@/world/grid'

import type { Amounts } from '@/core/types/material'
import type { ThermalNode } from './nodes'

type Exchanger = Building<'heat_exchanger'>

// The port filter may expose only a subset of the source mixture.
function moveFraction(source: Amounts, available: Amounts, fraction: number, target?: Amounts) {
  for (const [key, volume] of Object.entries(available)) {
    const moved = volume * fraction
    if (target) target[key] = (target[key] || 0) + moved
    source[key] = Math.max(0, (source[key] || 0) - moved)
    if (source[key] < 0.005) delete source[key]
  }
}

export function exchangeFluids(game: GameState, x: number, y: number, b: Exchanger, dt: number) {
  const hxMap = ensureFluidsMap(b)
  for (const d of DIRECTIONS) {
    if (!isHxFluidOpen(b, d)) continue
    const res = resolveFluidSourceAcrossBridge(game, x, y, d)
    if (!res) continue
    const nb = res.b
    if (!nb) continue
    const opp = rotate(d, 2)
    if (isPortClosed(nb, opp)) continue
    if (nb.type === 'heat_exchanger' && !isHxFluidOpen(nb, opp)) continue
    const hxKind = getFluidMapKind(hxMap)
    const hxVol = getFluidTotal(hxMap)

    if (nb.type === 'caster' && opp !== nb.dir) {
      if (hxKind === 'liquid' && hxVol > 0.01) {
        const sent = pushFluidToTarget(
          game,
          res.x,
          res.y,
          d,
          hxMap,
          Math.min(hxVol, 6.0 * dt),
          b.temp ?? AMBIENT_TEMP,
          'low',
          1.2,
        )
        if (sent > 1e-5) {
          moveFraction(hxMap, hxMap, Math.min(1, sent / hxVol))
          syncLegacyFluidFields(b)
        }
      }
      continue
    }
    if (nb.type === 'vent' && hxKind === 'gas' && hxVol > 0.05) {
      const exh = Math.min(hxVol, VENT_RATE_SLS * dt)

      moveFraction(hxMap, hxMap, Math.min(1, exh / hxVol))
      nb.venting = true
      nb.ventRate = Math.max(nb.ventRate || 0, dt > 1e-5 ? exh / dt : 0)
      syncLegacyFluidFields(b)
      continue
    }
    const isLowContainer =
      (isContainer(nb) &&
        getPressureTier(nb.type) === 'low' &&
        (nb.type !== 'valve' || (nb.open && (d === nb.dir || d === (nb.dir + 2) % 4)))) ||
      nb.type === 'heat_exchanger'
    if (!isLowContainer) continue
    const nbMap = ensureFluidsMap(nb)
    const nbKind = getFluidMapKind(nbMap)
    if (hxKind && nbKind && hxKind !== nbKind) continue
    const flowKind = hxKind || nbKind
    if (!flowKind) continue
    const isGasFlow = flowKind === 'gas'
    const unitCp = isGasFlow ? 0.28 : 35
    const hxCapMax = isGasFlow ? getGasCapSL('pipe') : PIPE_CAP_L
    const nbCap =
      nb.type === 'heat_exchanger' ? hxCapMax : isGasFlow ? getGasCapSL(nb.type) : getFluidCap(nb.type)
    const nbVol = getFluidTotal(nbMap)
    const hxFill = hxVol / Math.max(1, hxCapMax)
    const nbFill = nbVol / Math.max(1, nbCap)
    const vRate = nb.type === 'valve' ? (nb.flowRate ?? 1.0) : 1.0
    const maxStep = (isGasFlow ? 900 : 6.0) * vRate * dt
    const pushMaxStep = isGasFlow ? maxStep : maxStep * getPipeThermalFlowFactor(b)
    const pullMaxStep = isGasFlow ? maxStep : maxStep * getPipeThermalFlowFactor(nb)
    const canPushToNb = nb.type !== 'valve' || nb.dir === d
    const canPullFromNb = nb.type !== 'valve' || nb.dir === opp
    const minVol = isGasFlow ? 0.05 : 0.01

    if (Math.abs(hxFill - nbFill) <= 0.005) continue
    const eqVol = (hxVol + nbVol) * (hxCapMax / (hxCapMax + nbCap))
    if (canPushToNb && hxFill > nbFill && hxVol > minVol) {
      const want = Math.min(hxVol - eqVol, nbCap - nbVol, pushMaxStep)

      if (want <= 1e-4) continue
      const nbOldT = nb.temp ?? AMBIENT_TEMP
      moveFraction(hxMap, hxMap, Math.min(1, want / hxVol), nbMap)
      const nbNewTot = getFluidTotal(nbMap)
      if (nb.type === 'heat_exchanger') {
        const cOld = 180 + nbVol * unitCp
        nb.temp = (cOld * nbOldT + want * unitCp * (b.temp ?? AMBIENT_TEMP)) / (cOld + want * unitCp)
      } else if (nbNewTot > 1e-5) {
        nb.temp = (nbVol * nbOldT + want * (b.temp ?? AMBIENT_TEMP)) / nbNewTot
      }
    } else if (canPullFromNb && nbFill > hxFill && nbVol > minVol) {
      const filtNb = filterTankPortFluidMap(
        game,
        res.x,
        res.y,
        nb,
        res.portObj,
        opp,
        getPhaseSubMap(nbMap, flowKind),
      )
      const filtTot = getFluidTotal(filtNb)

      if (filtTot <= minVol) continue
      const want = Math.min(eqVol - hxVol, hxCapMax - hxVol, filtTot, pullMaxStep)

      if (want <= 1e-4) continue
      const cOld = 180 + hxVol * unitCp
      moveFraction(nbMap, filtNb, Math.min(1, want / filtTot), hxMap)
      b.temp =
        (cOld * (b.temp ?? AMBIENT_TEMP) + want * unitCp * (nb.temp ?? AMBIENT_TEMP)) / (cOld + want * unitCp)
    } else continue
    syncLegacyFluidFields(b)
    syncLegacyFluidFields(nb)
  }
}

// Fluid equalization precedes convection, so use the resulting volume and phase.
export function exchangeAir(
  game: GameState,
  x: number,
  y: number,
  b: Exchanger,
  selfNode: ThermalNode,
  dt: number,
  finMult: number,
) {
  const hxMap = b.fluids
  const hxKindNow = getFluidMapKind(hxMap)
  const hxCap = 180 + getFluidTotal(hxMap) * (hxKindNow === 'gas' ? 0.28 : 35)
  const wb = getEnvWindSpeed(game, x, y)
  const hxWindMult = 1 + 2.2 * wb
  const tBefore = typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP
  const envT = getEnvTemp(game, x, y)
  const envCap = 120 * getTileThermalCap(game, x, y)
  const cEffEnv = (hxCap * envCap) / (hxCap + envCap)
  const qEnv = Math.min(
    cEffEnv * Math.abs(tBefore - envT) * 0.82,
    135 * finMult * hxWindMult * Math.abs(tBefore - envT) * dt,
  )
  if (qEnv > 1e-4) {
    const sgn = tBefore > envT ? 1 : -1
    b.temp = Math.max(-40, Math.min(3200, tBefore - sgn * (qEnv / hxCap)))
    if (inBounds(x, y) && game.world.envTempGrid[y]) {
      game.world.envTempGrid[y][x] = Math.max(-40, Math.min(2000, envT + sgn * (qEnv / envCap)))
    }
    selfNode.fluxSum += qEnv
  }
  // Direct convective exchange with ambient air (25°C), strongly accelerated by wind speed
  const tNow = typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP
  const airAlpha = 1 - Math.exp(-HX_AIR_EXCHANGE_K * finMult * hxWindMult * dt)
  const airDelta = (AMBIENT_TEMP - tNow) * airAlpha
  if (Math.abs(airDelta) > 1e-4) {
    b.temp = Math.max(-40, Math.min(3200, tNow + airDelta))
    selfNode.fluxSum += Math.abs(airDelta) * hxCap
  }
}
