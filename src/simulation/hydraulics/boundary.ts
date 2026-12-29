import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { Face, Panel } from '@/core/types/space'
import { isStopped } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import { DX, DY, P_ATM_BAR, STEAM_TRAP_RATE_LS } from '@/data/balance'
import { liquidSocket } from '@/data/components'
import { blocksPlanar, opposite, siteOf } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { clearance } from '@/world/space/links'
import { dischargePoint, returnWater } from '../environment/media'
import { pumpDrive } from '../fluid/pump'
import { hydraulic, scaled } from '../fluid/liquids'
import { mixFluidMapInto } from '../fluid/mixing'
import { getLiquidTotal } from '../fluid/properties'
import { permits, type Circuit, type Node, type PumpSource, type Wheel } from './graph'
import { noFeedReason, portResistance, receiveAtSocket, socketFeed, socketGauge } from './socket'

export interface Supply {
  origin: Node
  pump?: PumpSource & { remainingKW: number }
  panel?: Panel
  gauge: number
  resistance: number
  limit: number
  draw: number
  fluids: Amounts
  temp: number
}
export interface Sink {
  receiver?: number
  back: number
  resistance: number
  limit: number
  panel?: Panel
  wheel?: Wheel
  dir?: Face
  prime?: boolean
  accept: (n: number, dp: number) => number
}

export function supplies(g: GameState, n: Node) {
  const all: Supply[] = []
  const { pipe } = n
  for (const source of n.pumps ?? []) {
    if (!getLiquidTotal(pipe.fluids) || n.gas) break
    const pump = source.device
    const { gauge, draw, limit, shaft } = pumpDrive(pump)
    const firstStroke = pump.energy?.workKW ?? ((pump.lastWaterLS ?? 0) * gauge) / 10
    // A pump's shutoff head and nameplate flow are independent maxima.
    // Q[L/s] * dp[bar] / 10 may never exceed its electrical input.
    if (draw && gauge)
      all.push({
        origin: n,
        gauge,
        pump: { ...source, remainingKW: Math.max(0, shaft - firstStroke) },
        limit,
        resistance: 0,
        draw,
        fluids: pipe.fluids,
        temp: pipe.temp,
      })
  }
  for (const p of n.ports) {
    if (!permits(pipe, p.dir) || p.fitting === 'inlet' || !p.opening) continue
    const feed = socketFeed(g, p)
    if (!feed) {
      p.message = noFeedReason(g, p)
      continue
    }
    all.push({
      origin: n,
      panel: p,
      gauge: feed.gauge,
      resistance: feed.resistance,
      draw: 0,
      limit: liquidSocket.maxRate * feed.section,
      fluids: feed.fluids,
      temp: feed.temp,
    })
  }
  return all
}

export function primer(n: Node, from: Supply, prev: Node | undefined): Sink {
  const { fluids, temp } = prev?.pipe ?? from
  return {
    prime: true,
    back: 0,
    resistance: portResistance(1, hydraulic(fluids).viscosity),
    limit: Infinity,
    accept(amount) {
      const map = prev ? fluids : scaled(fluids, amount)
      return mixFluidMapInto(n.pipe, map, amount, temp)
    },
  }
}

export function receivers(g: GameState, c: Circuit, n: Node, src: Supply, dt: number) {
  const sinks: Sink[] = []
  const { pipe } = n
  const { fluids, temp } = pipe
  const viscosity = hydraulic(fluids).viscosity
  for (const p of n.ports) {
    if (
      (p.rate ?? 0) > 0 ||
      p === src.panel ||
      p.cell === src.panel?.cell ||
      p.fitting === 'outlet' ||
      !permits(pipe, opposite[p.dir])
    )
      continue
    const section = p.opening * clearance(g.world, p.cell, p.dir, p)
    if (!section) continue
    sinks.push({
      receiver: p.cell,
      panel: p,
      dir: opposite[p.dir],
      back: socketGauge(g, p, fluids),
      limit: liquidSocket.maxRate * section - Math.abs(p.rate ?? 0),
      resistance: portResistance(section, viscosity),
      accept: (amount, dp) => receiveAtSocket(g, p, fluids, temp, amount, dp, dt),
    })
  }
  for (const { id, device, dir } of n.drains) {
    if (device.type === 'steam_trap' && isStopped(device)) continue
    const { x, y, z } = siteOf(id)
    const plane = atLevel(g, z)
    const ox = x + DX[device.dir],
      oy = y + DY[device.dir]
    if (isPortClosed(device, device.dir) || blocksPlanar(plane.world, ox, oy, device.dir)) continue
    const point = dischargePoint(plane, ox, oy)
    if (!point) continue
    const back = point.head - P_ATM_BAR
    const trap = device.type === 'steam_trap' ? device : undefined
    if (trap && !c.drains.has(trap)) c.drains.set(trap, 0)
    sinks.push({
      receiver: point.cell,
      dir,
      back,
      limit: trap ? STEAM_TRAP_RATE_LS - c.drains.get(trap)! : Infinity,
      wheel: device.type === 'hydro_turbine' ? device : undefined,
      resistance: portResistance(1, viscosity),
      accept(amount, dp) {
        const moved = returnWater(plane, ox, oy, fluids, amount, temp, back + dp, point)
        if (trap) c.drains.set(trap, c.drains.get(trap)! + moved / dt)
        return moved
      },
    })
  }
  return sinks
}
