import { isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import type { Building, Container, Tank, HydroReading } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Face, Panel } from '@/core/types/space'
import { MAX_PIPE_BRIDGES, PIPE_LIQUID_RATE_LS, PIPE_MAX_LOSS_BAR, PUMP_RATE_LS } from '@/data/balance'
import {
  adjacent,
  buildingAt,
  FACES,
  heightOf,
  opposite,
  panelAt,
  planarPortFree,
  UP,
} from '@/world/space/geometry'
import { joint } from '@/world/space/lines'
import { submerged, slot } from '@/world/space/links'
import { surfaces } from '@/world/space/sections'
import { getPipeThermalFlowFactor } from '../chemistry/remelt'
import { pipeSpan } from '../fluid/head'
import { phaseCapacity } from '../fluid/mixing'
import { getFluidTotal, getGasTotal, getLiquidTotal, getPressureTier } from '../fluid/properties'
import { resetSocket } from './socket'

export type Line = Exclude<Container, Tank>
export type Wheel = Building<'hydro_turbine'>
export type Trap = Building<'steam_trap'>
export interface PumpSource {
  device: Building<'pump'>
  id: number
}
export interface Node {
  id: number
  pipe: Line
  next: Edge[]
  ports: Panel[]
  drains: { id: number; device: Trap | Wheel; dir: Face }[]
  vent?: number
  pumps?: PumpSource[]
  room: number
  gas: number
  limit: number
  used: number
}
export interface Edge {
  to: Node
  dir: Face
  face?: Panel
  wheel?: Wheel
  resistance: number
  limit: number
}
export type Runner = HydroReading
export interface Circuit {
  nodes: Map<number, Node>
  panels: Set<Panel>
  wheels: Map<Wheel, Runner>
  drains: Map<Trap, number>
}

function line(b: Building | undefined | null): b is Line {
  return isContainer(b) && !isTankBuilding(b)
}

export function permits(b: Line, dir: Face) {
  return b.type !== 'valve' || (b.open && b.dir === dir && b.flowRate > 0)
}

// Rebuild this from saved inventory even if no simulation tick has run
// yet. Planning and playback must agree while paused after a reload.
export function columnState(pipe: Container) {
  const amount = getLiquidTotal(pipe.fluids)
  const room = Math.max(0, phaseCapacity(pipe, 'liquid') - amount)
  const gas = getGasTotal(pipe.fluids) + getGasTotal(pipe.held ?? {})
  return { room, gas, filled: room <= 1e-6 && gas < 1e-6 && amount > 0 }
}

// Only visit networks attached to an actual liquid interface. A naked pipe
// below a pond remains sealed. Never use the camera layer for connectivity.
export function network(g: GameState, pumpIds: Iterable<number>) {
  const w = g.world,
    s = w.space
  const circuit: Circuit = {
    nodes: new Map(),
    panels: new Set(),
    wheels: new Map(),
    drains: new Map(),
  }
  const { nodes, panels, wheels } = circuit
  const queue: Node[] = []
  // Several pumps can share one tee. A stopped neighbour never inherits
  // a live pump's pressure seed.
  const pumps = new Set(pumpIds)
  function node(id: number, pipe: Line) {
    const old = nodes.get(id)
    if (old) return old
    const { room, gas, filled } = columnState(pipe)
    const section =
      (pipe.type === 'valve' ? (pipe.open ? pipe.flowRate : 0) : 1) * getPipeThermalFlowFactor(pipe)
    const n: Node = {
      id,
      pipe,
      next: [],
      ports: [],
      drains: [],
      room,
      gas,
      limit: section * PIPE_LIQUID_RATE_LS,
      used: 0,
    }
    nodes.set(id, n)
    queue.push(n)
    pipe.head = {
      filled,
      highest: id,
      flowLS: 0,
    }
    if (gas < 1e-6) pipe.pressure = 0
    pipe.flowWarning = undefined
    pipe.lastFlowLS = 0
    if (!pipe.meterDt) pipe.faceRates = undefined
    return n
  }
  function attach(p: Panel) {
    if (panels.has(p)) return
    const id = adjacent(s, p.cell, p.dir)
    const b = buildingAt(w, id)
    if (!line(b)) {
      if (p.fitting === 'tap') {
        resetSocket(p)
        p.message = '面外请接管道'
        panels.add(p)
      }
      return
    }
    resetSocket(p)
    panels.add(p)
    const n = node(id, b)
    if (isPortClosed(b, opposite[p.dir])) p.message = '管口已关闭'
    else n.ports.push(p)
  }
  const ports = surfaces(s).ports
  for (const p of ports) {
    if (p.fitting === 'tap') attach(p)
    if (p.fitting !== 'outlet') continue
    const b = buildingAt(w, adjacent(s, p.cell, p.dir))
    if (line(b) && (getLiquidTotal(b.fluids) || submerged(w, p.cell, p.dir, slot(p).lo))) attach(p)
  }
  const addWheel = (b: Wheel) => {
    if (!wheels.has(b))
      wheels.set(b, { rate: 0, inlet: 0, outlet: 0, work: 0, pumpKW: 0, reason: '没有有效落差或下游已满' })
  }
  for (const a of queue) {
    const { id, pipe } = a
    const tier = getPressureTier(pipe.type)
    for (const dir of FACES) {
      const face = panelAt(s, id, dir)
      const slope = joint(s, id, dir)
      if (slope === undefined) {
        if (!planarPortFree(s, id, dir)) continue
        if (face && face.fitting !== 'pipe') {
          if (
            face.cell !== id &&
            (face.fitting === 'inlet' || face.fitting === 'outlet' || face.fitting === 'tap')
          )
            attach(face)
          continue
        }
        if (!face && dir >= UP) continue
      }
      if (isPortClosed(pipe, dir)) continue
      let to = slope ?? adjacent(s, id, dir)
      let b = buildingAt(w, to)
      let bridges = 0
      while (
        !face &&
        dir < UP &&
        b?.type === 'bridge' &&
        bridges < MAX_PIPE_BRIDGES &&
        planarPortFree(s, to, dir) &&
        !panelAt(s, to, dir)
      ) {
        to = adjacent(s, to, dir)
        b = buildingAt(w, to)
        bridges++
      }
      if (!b || isPortClosed(b, opposite[dir])) continue
      let wheel: Wheel | undefined
      if (b.type === 'pump' && b.dir === opposite[dir] && pumps.has(to) && !bridges && face?.opening !== 0) {
        ;(a.pumps ??= []).push({ device: b, id: to })
      }
      if (!face && slope === undefined && dir < UP && tier === 'low' && permits(pipe, dir)) {
        if (b.type === 'vent') a.vent = to
        if (b.type === 'steam_trap' && opposite[dir] !== b.dir) a.drains.push({ id: to, device: b, dir })
        // Find the upstream side even when discovery started at the
        // tailwater. The actual flow edge is installed only at the rear.
        if (
          b.type === 'hydro_turbine' &&
          !b.expander &&
          b.dir === opposite[dir] &&
          (!b.inFluids || !getFluidTotal(b.inFluids))
        ) {
          const rear = adjacent(s, to, dir)
          const input = buildingAt(w, rear)
          if (
            !isPortClosed(b, dir) &&
            !panelAt(s, to, dir) &&
            planarPortFree(s, to, dir) &&
            line(input) &&
            getPressureTier(input.type) === tier &&
            !isPortClosed(input, b.dir)
          )
            node(rear, input)
        }
        if (
          b.type === 'hydro_turbine' &&
          !b.expander &&
          b.dir === dir &&
          (!b.inFluids || !getFluidTotal(b.inFluids))
        ) {
          addWheel(b)
          if (isPortClosed(b, dir) || panelAt(s, to, dir) || !planarPortFree(s, to, dir)) continue
          const front = adjacent(s, to, dir)
          const target = buildingAt(w, front)
          if (!target) a.drains.push({ id: to, device: b, dir })
          if (!line(target) || isPortClosed(target, opposite[dir])) continue
          wheel = b
          b = target
          to = front
        }
      }
      if (!line(b) || getPressureTier(b.type) !== tier) continue
      const dest = node(to, b)
      if (face) {
        if (!panels.has(face)) resetSocket(face)
        panels.add(face)
      }
      if (!permits(pipe, dir) || !permits(b, dir) || face?.opening === 0) continue
      const span = pipeSpan(s, dir, heightOf(to) - heightOf(id), pipe, b, face?.opening, bridges)
      // A filled line loses the rated 0.04 bar per reference span at
      // 200 L/s. The pressure drop goes to zero with flow at equilibrium.
      a.next.push({
        to: dest,
        dir,
        face,
        wheel,
        resistance: (span.lossLength * PIPE_MAX_LOSS_BAR) / PUMP_RATE_LS,
        limit: span.section * PIPE_LIQUID_RATE_LS,
      })
    }
  }
  return circuit
}
