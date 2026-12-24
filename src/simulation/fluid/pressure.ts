import { pressureAlong } from './head'
import { joint, linkLength } from '@/world/space/lines'
import { vessels } from '@/data/vessels'
import { isPortClosed } from '@/buildings/masks'
import {
  adjacent,
  buildingAt,
  FACES,
  opposite,
  panelAt,
  UP,
  planarPortFree,
  heightOf,
  blocksPlanar,
} from '@/world/space/geometry'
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
  getPressureTier,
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
      if (!inBounds(nx, ny) || blocksPlanar(game.world, nx, ny, d)) continue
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

// All occupied planes refresh their own static pressures before the
// pumps charge a connected liquid line. The queue starts at powered pumps
// only. Every cycle loses head or breaks even, including a complete riser.
export function propagateSpatialPressure(game: GameState, seeds: number[]) {
  const w = game.world,
    s = w.space
  const fill = (b: Container) =>
    getLiquidTotal(b.fluids) / (isTankBuilding(b) ? b._capL || getFluidCap(b.type) : getFluidCap(b.type))
  // A mixed-density loop must not generate infinite head by repeatedly
  // walking its downhill side. Propagate a given pump front once per cell.
  const visited = new Set<number>()
  for (let i = 0; i < seeds.length; i++) {
    const id = seeds[i]!,
      a = buildingAt(w, id)
    if (!isContainer(a) || fill(a) < 0.7 || visited.has(id)) continue
    visited.add(id)
    for (const d of FACES) {
      const link = joint(s, id, d)
      const face = panelAt(s, id, d)
      if (link === undefined) {
        if (!planarPortFree(s, id, d) || (face ? face.fitting !== 'pipe' || !face.opening : d >= UP)) continue
      }
      if (a.type === 'valve' && (!a.open || a.dir !== d || (a.flowRate ?? 1) <= 0)) continue
      let to = link ?? adjacent(s, id, d)
      let b = buildingAt(w, to)
      let hops = 0
      while (
        !face &&
        d < UP &&
        b?.type === 'bridge' &&
        hops < 7 &&
        planarPortFree(s, to, d) &&
        !panelAt(s, to, d)
      ) {
        to = adjacent(s, to, d)
        b = buildingAt(w, to)
        hops++
      }
      if (!isContainer(b) || getPressureTier(a.type) !== getPressureTier(b.type)) continue
      if (b.type === 'valve' && (!b.open || b.dir !== d || (b.flowRate ?? 1) <= 0)) continue
      if (isPortClosed(a, d) || isPortClosed(b, opposite[d])) continue
      if (fill(b) < (isTankBuilding(b) ? 0.98 : 0.7)) continue
      if (visited.has(to)) continue
      const dz = heightOf(to) - heightOf(id)
      const resistance =
        Math.max(vessels[a.type].flowResistance, vessels[b.type].flowResistance) / (face?.opening ?? 1)
      const pressure = pressureAlong(
        a.fluids,
        a.pressure,
        dz,
        a.lastFlowLS ?? 0,
        linkLength(d, dz) + hops,
        resistance,
      )
      if (pressure <= 0.05 || pressure <= b.pressure + 0.005) continue
      const limit = vessels[b.type].maxBar
      if (pressure > limit) b.flowWarning = '低点超过耐压，请改用耐压管或降低入口压力'
      b.pressure = Math.min(limit, pressure)
      seeds.push(to)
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
