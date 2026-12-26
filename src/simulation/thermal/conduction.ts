import { exchangeLine } from './immersion'
import { METRIC, resistanceLength } from '@/data/scale'
import { atLevel } from '@/world/space/levels'
import { buildingAt, heightOf, opposite, siteOf } from '@/world/space/geometry'
import { inclines } from '@/world/space/lines'
import { contactHeat } from './physics'
import { resolveThroughBridge } from '@/buildings/connections'
import { isPortClosed } from '@/buildings/masks'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building, Conduit, Located } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import {
  DX,
  DY,
  HEAT_PIPE_CONDUCT_K,
  HEAT_PIPE_CAPACITY,
  HEAT_PIPE_HOP_LOSS,
  HEAT_TO_KW,
} from '@/data/balance'
import { hasPerk } from '@/progression/contracts'
import { getEnvTemp, getTileThermalCap } from '@/simulation/environment/temperature'
import { recordBuildingWork } from '@/simulation/telemetry'
import { inBounds } from '@/world/grid'

import { beginThermalStep } from './process'
import { isConduit, isChamber, isTankBuilding } from '@/buildings/guards'
import type { Direction } from '@/core/types/building'
import { exchangeIsolated } from './isolated'
import { exchangeAir, exchangeFluids } from './exchanger'
import { createThermalNodes, type ThermalNode } from './nodes'

interface ThermalEdge {
  a: ThermalNode
  b: ThermalNode
  dirAtoB: Direction
  dirBtoA: Direction
  k: number
  retention: number
}

// Nominal heat-pipe retention is specified per horizontal reference
// segment. Compound over actual length, including pass-through bridges.
export function retainedHeat(spans: number) {
  return (1 - HEAT_PIPE_HOP_LOSS) ** spans
}

function rejectHeat(game: GameState, x: number, y: number, q: number) {
  if (!inBounds(x, y) || !game.world.envTempGrid[y]) return
  const envCap = 120 * getTileThermalCap(game, x, y)
  // Historical maps returned only a fraction to the surface reservoir.
  const share = game.world.space.scale === METRIC ? 1 : 0.35
  const before = getEnvTemp(game, x, y)
  const after = Math.max(-40, Math.min(2000, before + (q * share) / envCap))
  game.world.envTempGrid[y][x] = after
  if (share === 1 && after === 2000)
    game.world.space.ledger.heatOut += Math.max(0, q - (after - before) * envCap)
}

type Conduits = readonly Located<Conduit>[]

export function solveConduction(game: GameState, thermalConduits: Conduits, dt: number) {
  if (!thermalConduits.length) return
  const { nodes, edges } = buildNetwork(game, thermalConduits, dt)
  conductHeat(game, edges, dt)
  recordTransfers(game, thermalConduits, nodes, dt)
}

// Registration, local convection and edge discovery must remain interleaved in map order.
function buildNetwork(game: GameState, thermalConduits: Conduits, dt: number) {
  const { nodes, resolve } = createThermalNodes(game)
  const edges: ThermalEdge[] = []
  const edgeKeys = new Set<string>()
  const finMult = hasPerk(game, 'hx_fins') ? 1.4 : 1.0
  for (const { x, y, b } of thermalConduits) {
    if (b.type === 'heat_exchanger' && b.isolated) {
      exchangeIsolated(game, x, y, b, dt, finMult)
      continue
    }
    const selfNode = resolve(x, y, b)
    if (!selfNode) continue
    const report = beginThermalStep(b, selfNode.cap)
    const initial = b.temp
    // Surface ambient heat loss on heat_pipe (contributes to distance loss)
    if (b.type === 'heat_pipe') {
      exchangeLine(game, x, y, b, dt)
    } else {
      exchangeFluids(game, x, y, b, dt)
      if (dt > 0) report.heating = (b.temp - initial) / dt
      exchangeAir(game, x, y, b, dt, finMult)
    }
    if (dt > 0) report.environment = (b.temp - initial) / dt - report.heating
    for (const d of DIRECTIONS) {
      if (isPortClosed(b, d)) continue
      const sx = x + DX[d],
        sy = y + DY[d]
      if (!inBounds(sx, sy)) continue
      const res = resolveThroughBridge(game, sx, sy, d)
      if (!res) continue
      const nb = res.b
      if (!nb) continue

      const opp = rotate(d, 2)
      if (isConduit(nb) && isPortClosed(nb, opp)) continue
      const nbNode = resolve(res.x, res.y, nb)
      if (!nbNode || nbNode === selfNode) continue
      const lo = Math.min(selfNode.id, nbNode.id)
      const hi = Math.max(selfNode.id, nbNode.id)
      const ek = `${lo}:${hi}`
      if (edgeKeys.has(ek)) continue
      edgeKeys.add(ek)
      const hasHP = selfNode.kind === 'hp' || nbNode.kind === 'hp'
      const bothHP = selfNode.kind === 'hp' && nbNode.kind === 'hp'
      const kCond = (bothHP ? HEAT_PIPE_CONDUCT_K : hasHP ? 225 : 165) * finMult
      const length =
        game.world.space.scale === METRIC ? resistanceLength(game.world.space, d, 0, res.bridges.length) : 1
      edges.push({
        a: selfNode,
        b: nbNode,
        dirAtoB: d,
        dirBtoA: opp,
        k: kCond / length,
        retention: hasHP ? retainedHeat(length) : 1,
      })
    }
  }

  return { nodes, edges }
}

// Pairwise substeps prevent overshoot and preserve per-hop heat loss.
function conductHeat(game: GameState, edges: readonly ThermalEdge[], dt: number) {
  const subSteps = 4
  const subDt = dt / subSteps
  for (let s = 0; s < subSteps; s++) {
    for (const e of edges) {
      const tA = e.a.getT()
      const tB = e.b.getT()
      const diff = tA - tB
      if (Math.abs(diff) < 0.05) continue
      const aHot = diff > 0
      const hot = aHot ? e.a : e.b
      const cold = aHot ? e.b : e.a
      const absDiff = Math.abs(diff)
      const qOut = contactHeat(absDiff, hot.cap, cold.cap, e.k, subDt, 0.85)
      if (qOut <= 1e-5) continue
      const qIn = qOut * e.retention
      hot.setT(Math.max(-40, Math.min(3200, hot.getT() - qOut / hot.cap)))
      cold.setT(Math.max(-40, Math.min(3200, cold.getT() + qIn / cold.cap)))
      if (e.retention < 1) {
        const qLost = qOut - qIn
        const lx = hot.kind === 'hp' ? hot.x : cold.x
        const ly = hot.kind === 'hp' ? hot.y : cold.y
        rejectHeat(game, lx, ly, qLost)
      }
      hot.outgoing += qOut
      cold.incoming += qIn
      if (qIn > cold.bestInFlux) {
        cold.bestInFlux = qIn
        cold.bestInDir = aHot ? e.dirBtoA : e.dirAtoB
      }
      if (qOut > hot.bestOutFlux) {
        hot.bestOutFlux = qOut
        hot.bestOutDir = aHot ? e.dirAtoB : e.dirBtoA
      }
    }
  }
}

function recordTransfers(
  game: GameState,
  thermalConduits: Conduits,
  nodeMap: ReadonlyMap<Building, ThermalNode>,
  dt: number,
) {
  for (const [b, n] of nodeMap) {
    if (!(isChamber(b) || isTankBuilding(b) || isConduit(b) || b.type === 'cell') || !b.thermal || dt <= 0)
      continue
    b.thermal.incoming = n.incoming / (n.cap * dt)
    b.thermal.outgoing = n.outgoing / (n.cap * dt)
    b.thermal.from = n.bestInDir
    b.thermal.to = n.bestOutDir
  }
  for (const { x, y, b } of thermalConduits) {
    if (b.type === 'heat_exchanger' && b.isolated) continue
    const n = nodeMap.get(b)
    const flux = n ? Math.max(n.incoming, n.outgoing, Math.abs(b.thermal?.environment ?? 0) * n.cap * dt) : 0
    const transferKW = dt > 1e-5 ? Math.round((flux / Math.max(0.016, dt)) * HEAT_TO_KW) : 0
    b.lastTransferKW = transferKW
    if (b.type === 'heat_pipe') {
      b.heatFlowDir = n && n.bestOutFlux > 0.05 ? n.bestOutDir : -1
      const tag =
        transferKW > 0
          ? `导热中 ${transferKW}kW (${Math.round(b.temp)}°C)`
          : `热平衡 (${Math.round(b.temp)}°C)`
      recordBuildingWork(b, dt, transferKW > 0, tag)
    } else {
      const envNow = Math.round(getEnvTemp(game, x, y))
      const tag =
        transferKW > 0
          ? `换热中 ${transferKW}kW (${Math.round(b.temp)}°C · 空气${envNow}°C)`
          : `热平衡 (空气${envNow}°C)`
      recordBuildingWork(b, dt, transferKW > 0, tag)
    }
  }
}

// Extend the same heat network across storeys after all planar nodes
// have registered. Ambient losses at each endpoint are handled separately.
export function conductInclines(game: GameState, dt: number) {
  if (!(dt > 0)) return
  const w = game.world
  const k = HEAT_PIPE_CONDUCT_K * (hasPerk(game, 'hx_fins') ? 1.4 : 1)
  const cap = HEAT_PIPE_CAPACITY
  for (const { from, to, dir } of inclines(w.space)) {
    const a = buildingAt(w, from),
      b = buildingAt(w, to)
    if (
      a?.type !== 'heat_pipe' ||
      b?.type !== 'heat_pipe' ||
      isPortClosed(a, dir) ||
      isPortClosed(b, opposite[dir])
    )
      continue
    const spans = resistanceLength(w.space, dir, heightOf(to) - heightOf(from))
    const q = contactHeat(a.temp - b.temp, cap, cap, k / spans, dt)
    if (Math.abs(q) < 1e-7) continue
    const hot = q > 0 ? a : b,
      cold = q > 0 ? b : a
    const keep = w.space.scale === METRIC ? retainedHeat(spans) : 1
    hot.temp -= Math.abs(q) / cap
    cold.temp += (Math.abs(q) * keep) / cap
    if (keep < 1) {
      const { x, y, z } = siteOf(q > 0 ? from : to)
      rejectHeat(atLevel(game, z), x, y, Math.abs(q) * (1 - keep))
    }
    const rate = Math.abs(q) / (cap * dt)
    if (hot.thermal) {
      hot.thermal.outgoing += rate
      hot.thermal.to = q > 0 ? dir : opposite[dir]
    }
    if (cold.thermal) {
      cold.thermal.incoming += rate * keep
      cold.thermal.from = q > 0 ? opposite[dir] : dir
    }
    for (const body of [a, b]) {
      body.lastTransferKW = Math.max(body.lastTransferKW, Math.round((Math.abs(q) * HEAT_TO_KW) / dt))
      body.stateTag = '跨层导热 ' + body.lastTransferKW + ' kW'
    }
  }
}
