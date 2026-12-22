import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { rotate } from '@/core/directions'
import type { Building, Direction, StreamReading } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { HEAT_TO_KW } from '@/data/balance'
import { exchangerWall } from '@/data/vessels'
import { throughWall } from './wall'
import { fluidHeatCapacity } from './physics'
import { getPipeThermalFlowFactor } from '../chemistry/remelt'
import { phaseCapacity, mixFluidMapInto } from '../fluid/mixing'
import {
  getFluidMapKind,
  getFluidTotal,
  getGasTotal,
  getLiquidTotal,
  getPressureTier,
  getTankPortPressure,
  syncLegacyFluidFields,
} from '../fluid/properties'
import { recordBuildingWork } from '../telemetry'

type Exchanger = Building<'heat_exchanger'>

function endpoint(game: GameState, x: number, y: number, hx: Exchanger, side: Direction) {
  if (isPortClosed(hx, side) || hx.fluidClosedMask & (1 << side)) return null
  const end = resolveFluidSourceAcrossBridge(game, x, y, side, true)
  if (!end || !isContainer(end.b)) return null
  const b = end.b
  const face = rotate(side, 2)
  const pressure = isTankBuilding(b) ? getTankPortPressure(b, face, end.portObj) : b.pressure
  return { ...end, b, face, pressure }
}

// Both streams are planned before either moves. The wall stores no material.
// A stopped or full circuit contributes no heat capacity to the other stream.
function plan(game: GameState, x: number, y: number, hx: Exchanger, side: Direction, dt: number) {
  const a = endpoint(game, x, y, hx, side)
  const b = endpoint(game, x, y, hx, rotate(side, 2))
  if (!a || !b || a.b === b.b || getPressureTier(a.b.type) !== getPressureTier(b.b.type)) return null
  const [up, down] = a.pressure > b.pressure ? [a, b] : [b, a]
  const dp = up.pressure - down.pressure
  if (dp <= 0.01) return null
  const src = up.b,
    dst = down.b
  const dir = up.face
  let opening = 1
  for (const p of [src, dst])
    if (p.type === 'valve') {
      if (!p.open || p.dir !== dir) return null
      opening = Math.min(opening, p.flowRate)
    }
  const map = filterTankPortFluidMap(game, up.x, up.y, src, up.portObj, dir, src.fluids)
  const kind = getFluidMapKind(map)
  if (!kind || (!isTankBuilding(dst) && getFluidMapKind(dst.fluids) && getFluidMapKind(dst.fluids) !== kind))
    return null
  const gas = kind === 'gas'
  const room = phaseCapacity(dst, kind) - (gas ? getGasTotal(dst.fluids) : getLiquidTotal(dst.fluids))
  const total = getFluidTotal(map)
  const rate = gas ? Math.min(900, dp * 450) : Math.min(12, dp * 60)
  const amount = Math.min(total * 0.5, room, rate * dt * opening * getPipeThermalFlowFactor(src))
  if (amount <= 1e-6) return null
  const capacity = ((fluidHeatCapacity(map) * amount) / total) * 0.15
  if (capacity <= 0) return null
  const reading: StreamReading = { kind, dir, inlet: src.temp, outlet: src.temp, flow: amount / dt }
  return { src, dst, map, total, amount, capacity, reading }
}

type Stream = NonNullable<ReturnType<typeof plan>>
function move(s: Stream) {
  const moved = mixFluidMapInto(s.dst, s.map, s.amount, s.reading.outlet)
  for (const [key, volume] of Object.entries(s.map)) {
    s.src.fluids[key] = (s.src.fluids[key] ?? 0) - (volume * moved) / s.total
  }
  syncLegacyFluidFields(s.src)
}

export function exchangeIsolated(
  game: GameState,
  x: number,
  y: number,
  hx: Exchanger,
  dt: number,
  finMult = 1,
) {
  const ns = plan(game, x, y, hx, 0, dt)
  const ew = plan(game, x, y, hx, 1, dt)
  hx.thermal = undefined
  hx.lastTransferKW = 0
  hx.channels = [null, null]
  if (ns && ew) {
    // Two extensions of one tank may otherwise double-spend the same charge.
    if (new Set([ns.src, ns.dst, ew.src, ew.dst]).size !== 4) {
      recordBuildingWork(hx, dt, false, '两路共用储罐，请分开接管')
      return
    }
    const { first, second, heat } = throughWall(
      { temp: ns.reading.inlet, capacity: ns.capacity },
      { temp: ew.reading.inlet, capacity: ew.capacity },
      exchangerWall,
      dt,
      finMult,
    )
    ns.reading.outlet = first
    ew.reading.outlet = second
    hx.lastTransferKW = (Math.abs(heat) / dt) * HEAT_TO_KW
  }
  if (ns) move(ns)
  if (ew) move(ew)
  hx.channels = [ns?.reading ?? null, ew?.reading ?? null]
  const tag =
    ns && ew
      ? hx.lastTransferKW > 0.01
        ? '隔壁换热'
        : '两路等温'
      : ns
        ? '东西路待流'
        : ew
          ? '南北路待流'
          : '两路待流'
  recordBuildingWork(hx, dt, !!(ns || ew), tag)
}
