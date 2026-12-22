import { isContainer, isTankBuilding } from '@/buildings/guards'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import type { Container, Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { COLS, DX, DY, ROWS } from '@/data/balance'
import { canFluidConnect } from '@/simulation/fluid/connections'
import {
  applyPressureThermalEffect,
  getFluidCap,
  getFluidMapKind,
  getLiquidTotal,
  getGasTotal,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { getBuildingAt, inBounds } from '@/world/grid'

import { updatePipePressure } from './pipePressure'
import { updateTankPressure } from './tank'

export function updatePressure(game: GameState, dt: number) {
  // Pass 1: Compute baseline hydrostatic (liquid) or ideal-gas (gas) pressure & ambient thermal drift
  const prevPressures = new Map<Container, number>()
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b) continue
      if (b.type === 'vent') {
        b.venting = false
        b.ventRate = 0
      }
      if (!isContainer(b)) continue
      prevPressures.set(b, b.pressure || 0)
      const tot = syncLegacyFluidFields(b)
      if (isTankBuilding(b)) updateTankPressure(game, x, y, b, dt)
      else updatePipePressure(game, x, y, b, dt, tot)
    }
  }

  return prevPressures
}

export function propagatePressure(game: GameState, pressureSeeds: Position[]) {
  // Pass 2b: Pascal hydrostatic pressure propagation for filled liquid lines
  let pHead = 0
  while (pHead < pressureSeeds.length) {
    const cur = requiredAt(pressureSeeds, pHead++)
    const a = getBuildingAt(game, cur.x, cur.y)
    if (!a || !isContainer(a) || !getLiquidTotal(a.fluids)) continue
    const aFill =
      getLiquidTotal(a.fluids) / (isTankBuilding(a) ? a._capL || getFluidCap(a.type) : getFluidCap(a.type))
    if (aFill < 0.7) continue
    const flowLS = a.lastFlowLS || 0
    const dynLoss = flowLS > 0.05 ? Math.min(0.04, 0.0028 * flowLS) : 0
    const nextP = +(a.pressure - dynLoss).toFixed(3)
    if (nextP <= 0.05) continue

    for (const d of DIRECTIONS) {
      if (a.type === 'valve' && (!a.open || d !== a.dir)) continue
      const nx = cur.x + DX[d]
      const ny = cur.y + DY[d]
      if (!inBounds(nx, ny)) continue
      const nb = getBuildingAt(game, nx, ny)
      if (!nb || !isContainer(nb) || !getLiquidTotal(nb.fluids)) continue
      if (!canFluidConnect(a, nb, d)) continue
      if (nb.type === 'valve' && (!nb.open || d !== nb.dir)) continue
      const nbFill =
        getLiquidTotal(nb.fluids) /
        (isTankBuilding(nb) ? nb._capL || getFluidCap(nb.type) : getFluidCap(nb.type))
      if ((nb.type === 'tank' || nb.type === 'hp_tank') && nbFill < 0.98) continue
      if (nbFill >= 0.7 && nextP > nb.pressure + 0.005) {
        nb.pressure = nextP
        pressureSeeds.push({ x: nx, y: ny })
      }
    }
  }
}

export function applyPressureHeat(prevPressures: Map<Container, number>) {
  // Apply liquid isentropic thermal effect only (gas adiabatic compression/expansion is handled at compressor/regulator/turbine to prevent P<->T positive feedback)
  for (const [b, oldP] of prevPressures.entries()) {
    if (b.fluidType && b.volL > 0.01 && !getGasTotal(b.fluids) && getFluidMapKind(b.fluids) === 'liquid') {
      b.temp = applyPressureThermalEffect(b.fluidType, b.temp, oldP, b.pressure)
    }
  }
}
