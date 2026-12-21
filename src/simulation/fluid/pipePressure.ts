import { isContainer } from '@/buildings/guards'
import { DIRECTIONS } from '@/core/directions'
import type { Container } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY } from '@/data/balance'
import { hasPerk } from '@/progression/contracts'
import { coolAndEmitEnvHeat } from '@/simulation/environment/temperature'
import { canFluidConnect } from '@/simulation/fluid/connections'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import {
  ensureFluidsMap,
  getFluidCap,
  getFluidMapKind,
  getFluidPhasePoints,
  getGasCapSL,
  getMaxBarForType,
  getPressureTier,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { getBuildingAt, inBounds } from '@/world/grid'

import type { Tank } from '@/core/types/building'
export function updatePipePressure(
  game: GameState,
  x: number,
  y: number,
  b: Exclude<Container, Tank>,
  dt: number,
  tot: number,
) {
  if (tot < 0.005) {
    b.fluids = {}
    b.volL = 0
    b.fluidType = null
    b.pressure = 0
    return
  }
  let kind = getFluidMapKind(b.fluids)
  b.temp = coolAndEmitEnvHeat(
    game,
    x,
    y,
    b.temp,
    dt,
    b.type === 'insulated_pipe' ? 0.0025 : hasPerk(game, 'hx_fins') ? 0.0225 : 0.045,
    b.type === 'insulated_pipe' ? 0.02 : 0.18,
  )

  // Spontaneous in-pipe phase change (zero mass loss!)
  const waterBoilC = getFluidPhasePoints('water', b.pressure || 0).boilC
  if (kind === 'liquid' && (b.fluids.water || 0) >= tot * 0.99 && b.temp >= waterBoilC + 1.5) {
    const needSL = (b.fluids.water || 0) * 1358.7
    const gasCap = getGasCapSL(b.type)
    if (needSL <= gasCap) {
      // Fits completely as steam in this container -> exact mass-conserved full boil
      b.fluids = { steam: needSL }
      b.temp = Math.max(waterBoilC + 4, b.temp - 25)
      syncLegacyFluidFields(b)
      kind = 'gas'
      b.lastPhaseEvent = '汽化'
    } else {
      // Progressive boiling: vaporize only what fits into adjacent empty/gas low-P pipes (0% water lost)
      let boiledL = 0
      const maxBoilL = Math.min(b.fluids.water ?? 0, 0.45 * dt)
      for (const d of DIRECTIONS) {
        if (boiledL >= maxBoilL) break
        const nx = x + DX[d],
          ny = y + DY[d]
        if (!inBounds(nx, ny)) continue
        const nb = getBuildingAt(game, nx, ny)
        if (!nb || !isContainer(nb) || getPressureTier(nb.type) !== getPressureTier(b.type)) continue
        if (!canFluidConnect(b, nb, d)) continue
        const nbKind = getFluidMapKind(ensureFluidsMap(nb))
        if (nbKind && nbKind !== 'gas') continue
        const wantSL = (maxBoilL - boiledL) * 1358.7
        const movedSL = mixFluidMapInto(nb, { steam: wantSL }, wantSL, waterBoilC + 8)
        if (movedSL > 1e-4) {
          const usedL = movedSL / 1358.7
          b.fluids.water = Math.max(0, (b.fluids.water ?? 0) - usedL)
          boiledL += usedL
        }
      }
      if (boiledL > 1e-5) {
        b.temp = Math.max(waterBoilC, b.temp - boiledL * 35)
        b.lastPhaseEvent = '渐进汽化'
        syncLegacyFluidFields(b)
      }
    }
  } else if (kind === 'gas' && (b.fluids.steam || 0) >= tot * 0.98 && b.temp <= waterBoilC - 3.5) {
    // Spontaneous condensation inside pipe back to liquid water (exact mass conservation)
    const waterL = Math.min(getFluidCap(b.type), Math.max(0.005, (b.fluids.steam || 0) * 0.000736))
    b.fluids = { water: waterL }
    b.temp = Math.min(waterBoilC - 2, b.temp + 16)
    syncLegacyFluidFields(b)
    kind = 'liquid'
    b.lastPhaseEvent = '冷凝'
  }

  const curTot = syncLegacyFluidFields(b)
  if (kind === 'gas') {
    // Ideal Gas Law: P_abs = (V_SL / V_geo) * (T_K / 298.15), P_gauge = max(0, P_abs - 1)
    const geoL = getFluidCap(b.type)
    const tK = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15)
    const pAbs = (curTot / geoL) * (tK / 298.15)
    const maxBar = getMaxBarForType(b.type)
    b.pressure = +Math.min(maxBar, Math.max(0.05, pAbs - 1.0)).toFixed(2)
  } else {
    const fill = Math.min(1, curTot / getFluidCap(b.type))
    b.pressure = +(fill * 1.5).toFixed(2)
  }
}
