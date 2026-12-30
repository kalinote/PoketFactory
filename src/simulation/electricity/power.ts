import { siteOf } from '@/world/space/geometry'
import { surfaces } from '@/world/space/sections'
import type { Panel } from '@/core/types/space'
import { getBuildingPowerDemand, isConsumerMachine, isPowerFacility } from '@/buildings/kinds'
import { requiredAt } from '@/core/collections'
import type { GameState, PowerNetwork, PowerNode } from '@/core/types/game'
import { COLS, GATE_KW, ROWS } from '@/data/balance'
import { RELAY_RANGE, SOLAR_OUTPUT, TERMINAL_LINK_RANGE, TERMINAL_SUPPLY_RADIUS } from '@/data/buildings'
import { getBuildingAt } from '@/world/grid'
import { readyToDischarge } from './electrochem'

export function circleIntersectsTile(cx: number, cy: number, r: number, tx: number, ty: number) {
  const closestX = Math.max(tx, Math.min(cx, tx + 1))
  const closestY = Math.max(ty, Math.min(cy, ty + 1))
  const dx = cx - closestX
  const dy = cy - closestY
  return dx * dx + dy * dy <= r * r + 1e-6
}

export function recomputePowerGrid(game: GameState) {
  const nodes: PowerNode[] = []
  const consumers = []
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b) continue
      if (isPowerFacility(b.type, b.legacy)) {
        b.netId = -1
        nodes.push({ x, y, b, idx: nodes.length, links: [] })
      } else if (isConsumerMachine(b.type)) {
        b.powered = false
        b.powerRatio = 0
        b.netId = -1
        consumers.push({ x, y, b })
      }
    }
  }

  const links = []
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = requiredAt(nodes, i)
      const c = requiredAt(nodes, j)
      const aRelay = a.b.type === 'relay'
      const cRelay = c.b.type === 'relay'
      const aTerm = a.b.type === 'terminal'
      const cTerm = c.b.type === 'terminal'
      // Relays and Terminals can connect to other power facilities; Generators don't link directly to each other without relay/terminal
      let maxRange = 0
      if (aRelay || cRelay) maxRange = RELAY_RANGE
      else if (aTerm || cTerm) maxRange = TERMINAL_LINK_RANGE
      if (maxRange <= 0) continue

      const dist = Math.hypot(a.x - c.x, a.y - c.y)
      if (dist <= maxRange + 1e-6) {
        a.links.push(j)
        c.links.push(i)
        links.push({ x1: a.x, y1: a.y, x2: c.x, y2: c.y, aIdx: i, bIdx: j })
      }
    }
  }

  const visited = new Uint8Array(nodes.length)
  const networks: PowerNetwork[] = []
  for (let i = 0; i < nodes.length; i++) {
    if (visited[i]) continue
    const comp = []
    const q = [i]
    visited[i] = 1
    while (q.length) {
      const cur = q.shift()
      if (cur === undefined) break
      const node = requiredAt(nodes, cur)
      comp.push(node)
      for (const nb of node.links) {
        if (!visited[nb]) {
          visited[nb] = 1
          q.push(nb)
        }
      }
    }
    const netId = networks.length
    let supply = 0
    let baseSupply = 0
    let dispatchKW = 0,
      dispatchCount = 0
    let batteryDischargeKW = 0
    let batteryChargeKW = 0,
      processKW = 0
    let batteryCount = 0
    const terminals = []
    for (const n of comp) {
      n.b.netId = netId
      if (n.b.type === 'solar') {
        supply += SOLAR_OUTPUT
        baseSupply += SOLAR_OUTPUT
      } else if (n.b.type === 'regulator' || n.b.type === 'turbine' || n.b.type === 'hydro_turbine') {
        const g = n.b.type === 'hydro_turbine' ? n.b.genKW : Math.round(n.b.genKW || 0)
        supply += g
        baseSupply += g
      } else if (n.b.type === 'cell') {
        if (n.b.cellMode === 'electrolysis') {
          processKW += n.b.energy?.requestKW ?? 0
          continue
        }
        const g = n.b.genKW
        const ch = n.b.chargeKW
        supply += g
        if (n.b.storageActive) {
          batteryDischargeKW += g
          batteryChargeKW += ch
          batteryCount += 1
        } else {
          baseSupply += g
          if (n.b.circuit === 'grid') {
            dispatchKW += g
            if (readyToDischarge(n.b)) dispatchCount++
          }
        }
      } else if (n.b.type === 'terminal') terminals.push(n)
    }
    networks.push({
      id: netId,
      nodes: comp,
      terminals,
      supply,
      baseSupply,
      dispatchKW,
      dispatchCount,
      batteryDischargeKW,
      batteryChargeKW,
      batteryCount,
      baseDemand: processKW,
      demand: batteryChargeKW + processKW,
      ratio: 0,
    })
  }

  // Assign each consumer to covering terminal networks (prefer highest supply network if overlapped)
  for (const c of consumers) {
    let bestNet = null
    for (const net of networks) {
      let covered = false
      for (const t of net.terminals) {
        if (circleIntersectsTile(t.x + 0.5, t.y + 0.5, TERMINAL_SUPPLY_RADIUS, c.x, c.y)) {
          covered = true
          break
        }
      }
      if (covered) {
        if (!bestNet || net.supply > bestNet.supply) bestNet = net
      }
    }
    if (bestNet) {
      c.b.powered = true
      c.b.netId = bestNet.id
      const dVal = getBuildingPowerDemand(c.b)
      bestNet.baseDemand += dVal
      bestNet.demand += dVal
    }
  }

  let totalSupply = 0
  let totalDemand = 0
  // The signal receiver draws standby power from the same terminal
  // coverage as an ordinary machine. Unwired gates remain wholly passive.
  const drives: { gate: Panel; net: PowerNetwork }[] = []
  if (game.world.space.panels.size)
    for (const gate of surfaces(game.world.space).drives) {
      const { x, y, z } = siteOf(gate.cell)
      if (z !== game.world.level) continue
      gate.driveRatio = 0
      if (!gate.control || (gate.control.manual && !gate.control.logic)) continue
      let best: PowerNetwork | undefined
      for (const net of networks)
        if (
          (!best || net.supply > best.supply) &&
          net.terminals.some((t) => circleIntersectsTile(t.x + 0.5, t.y + 0.5, TERMINAL_SUPPLY_RADIUS, x, y))
        )
          best = net
      if (!best) totalDemand += GATE_KW
      else {
        best.baseDemand += GATE_KW
        best.demand += GATE_KW
        drives.push({ gate, net: best })
      }
    }
  for (const net of networks) {
    // A full 140 kW cell at 30 Hz can produce 139.99999999999997 kW.
    // Round only the arithmetic noise at balance, never a real power deficit.
    net.ratio =
      net.demand > 0
        ? net.demand - net.supply <= 1e-9
          ? 1
          : net.supply / net.demand
        : net.supply > 0
          ? 1
          : 0
    // Unregulated generators may still spin against a dump load.
    // Attribute their unused output pro rata without feeding it back as supply.
    const utilization = net.supply > 0 ? Math.min(1, net.demand / net.supply) : 0
    for (const { b } of net.nodes)
      if (b.energy?.generationKW) {
        b.energy.usedKW = b.energy.generationKW * utilization
        b.energy.curtailedKW = b.energy.generationKW - b.energy.usedKW
      }
    totalSupply += net.supply
    totalDemand += net.demand
  }
  for (const { gate, net } of drives) gate.driveRatio = net.ratio
  // Unpowered consumers also count toward global demand display
  for (const c of consumers) {
    if (c.b.powered && c.b.netId >= 0) {
      c.b.powerRatio = requiredAt(networks, c.b.netId).ratio
    } else {
      c.b.powerRatio = 0
      totalDemand += getBuildingPowerDemand(c.b)
    }
  }

  game.world.powerState = { networks, links, totalSupply, totalDemand }
}
