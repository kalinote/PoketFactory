import { permeability } from '@/data/interfaces'
import { FLUIDS } from '@/data/fluids'
import { areaFactor } from '@/data/scale'
import { detailedCells } from './channel'
import type { GameState } from '@/core/types/game'
import type { AirFlow } from '@/core/types/air'
import type { Amounts } from '@/core/types/material'
import type { Face, Space, Panel } from '@/core/types/space'
import { AREA, MIX_STEP, UPPER_AIR } from '@/data/atmosphere'
import { P_ATM_BAR, COLS, DX, DY } from '@/data/balance'
import {
  adjacent,
  solid,
  DOWN,
  FACES,
  heightOf,
  opposite,
  panelAt,
  UP,
  gasVolume,
} from '@/world/space/geometry'
import { surfaces } from '@/world/space/sections'
import { gasPassage, obstruction } from '@/world/space/links'
import { mixtureCapacity } from '../thermal/physics'
import { airProperties, readAir, scaleMixture, storeAir, type AirSample } from '../environment/air'
import { activation as airActivation, clearReadings, reactCell } from './chemistry'
import { account } from './reactionMeter'
import { addMoles } from '../fluid/balance'
import { getEnvTemp, addEnvHeat } from '../environment/temperature'
import { contactHeat } from '../thermal/physics'

import { fluidEnthalpy, vaporOffset } from '../fluid/balance'
import { crossing } from './process'
import { portMeter } from './meter'
type Node = {
  air: AirSample
  incoming: Amounts
  rate: number
  receivedHeat: number
  flow: AirFlow
  pass: number
  windX: number
  windY: number
}
function frame(g: GameState, air: AirSample, roof: number, exterior = false): Node {
  const atm = g.world.atmosphere
  const jet = exterior ? undefined : atm.jets.get(air.id)
  // An outdoor wind cannot drive a current under a sealed roof. Local
  // blowers, buoyancy and pressure gradients remain active inside.
  const wind = air.space.room === 0 && heightOf(air.id) > roof ? atm.map.wind : undefined
  const x = (wind ? wind.speed * DX[wind.dir] : 0) + (jet ? jet.speed * DX[jet.dir] : 0)
  const y = (wind ? wind.speed * DY[wind.dir] : 0) + (jet ? jet.speed * DY[jet.dir] : 0)
  const factor = Math.min(0.09, 0.18 / (Math.abs(x) + Math.abs(y) || 1))
  return {
    air,
    incoming: {},
    rate: 0,
    receivedHeat: 0,
    flow: { incoming: 0, outgoing: 0, outsideIn: 0, outsideOut: 0, rise: 0, dx: 0, dy: 0 },
    pass: exterior ? 1 : obstruction(g.world, air.id),
    windX: x * factor,
    windY: y * factor,
  }
}
function add(map: Amounts, sample: AirSample, n: number) {
  for (const key in sample.fractions) map[key] = (map[key] ?? 0) + n * (sample.fractions[key] ?? 0)
}
function deliver(source: Node, target: Node, request: number) {
  const n =
    request * (source.rate > 0.95 * source.air.amountSL ? (0.95 * source.air.amountSL) / source.rate : 1)
  if (!(n > 0)) return 0
  source.flow.outgoing += n
  target.flow.incoming += n
  add(target.incoming, source.air, n)
  target.receivedHeat += source.air.temp * source.air.capacity * (n / source.air.amountSL)
  return n
}
function record(flow: AirFlow, d: Face, n: number) {
  if (d >= 4) {
    flow.rise += d === UP ? n : -n
    return
  }
  flow.dx += n * (DX[d as number] ?? 0)
  flow.dy += n * (DY[d as number] ?? 0)
  if (n > (flow.strongestOut ?? 1e-7)) {
    flow.toward = d
    flow.strongestOut = n
  }
  if (-n > (flow.strongestIn ?? 1e-7)) {
    flow.from = d
    flow.strongestIn = -n
  }
}

interface Link {
  a: Node
  b: Node
  d: Face
  ab: number
  ba: number
  outside: boolean
  panel?: Panel
}
function compositionDiff(a: Amounts, b: Amounts) {
  if (a === b) return false
  for (const k in a) if (Math.abs((a[k] ?? 0) - (b[k] ?? 0)) > 2e-6) return true
  for (const k in b) if (!a[k] && (b[k] ?? 0) > 2e-6) return true
  return false
}
function request(a: Node, b: Node, d: Face, open: number, outside: boolean, panel?: Panel): Link | undefined {
  const l = a.air,
    r = b.air
  const pass = open * Math.min(a.pass, b.pass)
  if (!pass) return
  const v = Math.min(l.volumeL, r.volumeL)
  const diff = l.pressure - r.pressure
  const horizontal = d < 4
  const dx = DX[d as number] ?? 0,
    dy = DY[d as number] ?? 0
  const driveA = Math.max(0, a.windX * dx + a.windY * dy)
  const driveB = Math.max(0, -b.windX * dx - b.windY * dy)
  if (
    !driveA &&
    !driveB &&
    l.fractions === r.fractions &&
    Math.abs(diff) <= 0.00009 &&
    Math.abs(l.temp - r.temp) <= 0.02
  )
    return
  const gradient = Math.abs(l.temp - r.temp) > 0.02 || compositionDiff(l.fractions, r.fractions)
  // Diffusion swaps equal amounts; a pressure difference moves net mass.
  // An active air column cannot drain a tiny residual pocket in a single tick.
  let swap = gradient ? 0.047 * v * Math.min(l.amountSL / l.volumeL, r.amountSL / r.volumeL) : 0
  if (!horizontal) {
    const upper = d === UP ? r : l,
      lower = d === UP ? l : r
    const buoyancy = Math.max(0, (upper.density - lower.density) / Math.max(1e-8, upper.density))
    if (buoyancy > 0.00001 && gradient) swap += Math.min(l.amountSL, r.amountSL) * Math.sqrt(buoyancy) * 0.1
  }
  const drift = Math.abs(diff) > 0.00009 ? (0.13 * diff * v * 298.15) / P_ATM_BAR : 0
  const ab = pass * (swap + driveA * l.amountSL + Math.max(0, drift) / (l.temp + 273.15))
  const ba = pass * (swap + driveB * r.amountSL + Math.max(0, -drift) / (r.temp + 273.15))
  if (ab + ba <= 1e-12) return
  a.rate += ab
  b.rate += ba
  return { a, b, d, ab, ba, outside, panel }
}
// A clear shaft into the unmapped sky has a finite ventilation rate.
// Even a single roof, water seal or closed legacy damper blocks the entire
// outside path. Open holes in plates exchange with their direct neighbour.
const roofs = new WeakMap<Space, { rev: number; heights: Int16Array }>()
function skyLimits(g: GameState) {
  const w = g.world,
    s = w.space
  let cached = roofs.get(s)
  if (!cached || cached.rev !== s.revision) {
    const heights = new Int16Array(AREA).fill(-1)
    const block = (i: number, z: number) => {
      if (z > heights[i]!) heights[i] = z
    }
    // Plates and solids shade the cell below their upper face. A device
    // and a partially filled cell can still exchange with the air above.
    for (const p of surfaces(s).faces)
      if (p.dir >= UP) block(p.cell % AREA, heightOf(p.cell) - (p.dir === DOWN ? 1 : 0))
    for (const id of s.changed) if (solid(w, id)) block(id % AREA, heightOf(id))
    for (const [z, plane] of s.levels)
      if (z > 0) {
        for (let y = 0; y < plane.grid.length; y++)
          for (const [x, b] of plane.grid[y]!.entries()) if (b) block(y * COLS + x, z - 1)
      }
    for (const [id, column] of w.atmosphere.spaces) if (column.room) block(id, w.atmosphere.map.layers - 1)
    cached = { heights, rev: s.revision }
    roofs.set(s, cached)
  }
  if (!s.liquids.size && !s.deposits.size) return cached.heights
  const heights = cached.heights.slice()
  for (const occupied of [s.liquids, s.deposits])
    for (const id of occupied.keys()) {
      const z = heightOf(id)
      if (z > 0 && z - 1 > heights[id % AREA]!) heights[id % AREA] = z - 1
    }
  return heights
}
function nearBackground(stock: Amounts, fractions: Amounts, amount: number, tolerance: number) {
  for (const key in stock)
    if (Math.abs(stock[key]! - (fractions[key] ?? 0) * amount) >= tolerance) return false
  return true
}
function commit(game: GameState, node: Node, ceilings: Int16Array, baseCapacity: number) {
  const { air, flow } = node
  const id = air.id
  const w = game.world
  const active = air.temp >= airActivation - 0.5
  // The unmodified atmosphere above the terrain has no thermal contact
  // with the ground. A passive neighbour needn't allocate a stock map.
  if (id >= AREA && !flow.incoming && !flow.outgoing && !active && !w.media.has(id)) return
  const ground =
    id < AREA && !panelAt(w.space, id, DOWN) && !w.space.liquids.has(id) && !w.space.deposits.has(id)
  const x = id % COLS,
    y = Math.floor(id / COLS)
  const groundT = ground ? getEnvTemp(game, x, y) : 25
  const excess = groundT > 25 ? groundT - 25 : groundT < 20 ? groundT - 20 : 0
  const exchange = ground && (Math.abs(excess) > 0.02 || Math.abs(air.temp - air.space.tempC) > 0.02)
  if (!flow.outgoing && !flow.incoming && !active && !exchange && !w.media.has(id)) return
  const left = Math.max(0, air.amountSL - flow.outgoing)
  const stock = scaleMixture(air.fractions, left)
  for (const k in node.incoming) stock[k] = (stock[k] ?? 0) + (node.incoming[k] ?? 0)
  let amount = left + flow.incoming
  let heat = (air.amountSL ? (air.temp * air.capacity * left) / air.amountSL : 0) + node.receivedHeat
  let capacity: number | undefined
  const vent = air.space.opening * node.pass
  if (vent && air.volumeL > 0 && heightOf(id) > ceilings[id % AREA]!) {
    const exchanged = 1 - Math.exp(-vent * MIX_STEP)
    const ambient = air.space
    const nominal = (air.volumeL * ambient.amountSL) / ambient.volumeL
    const incoming = nominal * exchanged
    const outgoing = amount * exchanged
    if (w.space.chemistry?.cell === id) {
      account(w.space, id, addMoles({}, stock, exchanged), -1)
      account(w.space, id, addMoles({}, ambient.fractions, incoming))
    }
    const atm = w.atmosphere
    const ambientCapacity = ambient === atm.map.base ? baseCapacity : mixtureCapacity(ambient.fractions)
    const incomingHeat = incoming * ambientCapacity * ambient.tempC
    let boundaryHeat = incomingHeat - heat * exchanged
    for (const k in stock) {
      const n = stock[k]! * exchanged
      boundaryHeat -= vaporOffset(k) * n
      stock[k] = stock[k]! - n
      atm.exported[k] = (atm.exported[k] ?? 0) + n
    }
    for (const k in ambient.fractions) {
      const n = incoming * ambient.fractions[k]!
      boundaryHeat += vaporOffset(k) * n
      stock[k] = (stock[k] ?? 0) + n
      atm.imported[k] = (atm.imported[k] ?? 0) + n
    }
    flow.outsideIn += incoming
    flow.outsideOut += outgoing
    flow.incoming += incoming
    flow.outgoing += outgoing
    amount += incoming - outgoing
    heat = heat * (1 - exchanged) + incomingHeat
    w.space.ledger.atmosphericHeat += boundaryHeat
    capacity = mixtureCapacity(stock)
    // Merge only tiny outdoor residuals, balancing each species through
    // the same sky opening. A sealed or fully flooded cell is never reset.
    if (
      !exchange &&
      !active &&
      !w.space.liquids.has(id) &&
      !w.space.deposits.has(id) &&
      Math.abs(amount - nominal) < 0.05 &&
      nearBackground(stock, ambient.fractions, nominal, 0.05) &&
      Math.abs(heat / Math.max(1e-9, capacity) - ambient.tempC) < 0.02
    ) {
      w.space.ledger.atmosphericHeat += nominal * ambientCapacity * ambient.tempC - heat
      for (const k in stock) {
        const diff = stock[k]! - (ambient.fractions[k] ?? 0) * nominal
        w.space.ledger.atmosphericHeat -= diff * vaporOffset(k)
        if (diff > 0) {
          atm.exported[k] = (atm.exported[k] ?? 0) + diff
          flow.outsideOut += diff
          flow.outgoing += diff
        } else if (diff < 0) {
          atm.imported[k] = (atm.imported[k] ?? 0) - diff
          flow.outsideIn -= diff
          flow.incoming -= diff
        }
      }
      atm.flows.set(id, flow)
      w.media.delete(id)
      return
    }
  }
  capacity ??= mixtureCapacity(stock)
  let temp = capacity ? heat / capacity : air.space.tempC
  if (exchange && capacity > 0) {
    const q = contactHeat(excess - (temp - air.space.tempC), capacity, 120, 4, MIX_STEP)
    addEnvHeat(game, x, y, -q / 120)
    w.space.ledger.groundHeat += q
    temp += q / capacity
  }
  // Exact default parcels (e.g. a uniform through-wind) need no storage.
  // Leave small residuals intact, including a recorded vacuum.
  if (
    !w.media.has(id) &&
    Math.abs(amount - air.amountSL) < 1e-10 &&
    Math.abs(temp - air.temp) < 1e-10 &&
    nearBackground(stock, air.fractions, amount, 1e-10)
  ) {
    w.atmosphere.flows.set(id, flow)

    return
  }
  // stock is the private, post-transfer inventory of this node. Reuse it
  // for the resulting fractions. The air samples for other nodes and the
  // map's background composition are still immutable for the whole pass.
  if (amount > 0) {
    const fraction = 1 / amount
    for (const key in stock) {
      if (stock[key]! > 0) stock[key] = stock[key]! * fraction
      else delete stock[key]
    }
  }
  storeAir(game, id, amount, stock, temp)
  w.atmosphere.flows.set(id, flow)
}

// Only neighbour IDs and panel identities live across batches. Apertures,
// liquid seals, deposits, headspace and obstructions are read again before
// every simultaneous solve. A terrain transaction invalidates the stencil.
interface AirEdge {
  next: number
  d: Face
  panel: Panel | undefined
}
function blankGraph(s: Space) {
  return {
    revision: s.revision,
    panels: s.panels,
    size: s.panels.size,
    min: s.minZ,
    max: s.maxZ,
    faces: new Map<number, AirEdge[]>(),
  }
}
const graphs = new WeakMap<Space, ReturnType<typeof blankGraph>>()
function airGraph(s: Space) {
  let graph = graphs.get(s)
  if (
    !graph ||
    graph.revision !== s.revision ||
    graph.panels !== s.panels ||
    graph.size !== s.panels.size ||
    graph.min !== s.minZ ||
    graph.max !== s.maxZ
  ) {
    graph = blankGraph(s)
    graphs.set(s, graph)
  }
  return graph.faces
}

/** Two passes over active faces. Normalise all simultaneous requests from
 * each source before any inventory changes. The sky is an actual boundary. */
export function mixSpatialAir(game: GameState) {
  const w = game.world,
    s = w.space,
    atm = w.atmosphere
  const nodes = new Map<number, Node>(),
    active = new Set<number>(),
    links: Link[] = []
  const ceilings = skyLimits(game)
  const graph = airGraph(s)
  const base = airProperties(atm.map.base.fractions)
  function node(id: number, volume?: number) {
    let value = nodes.get(id)
    if (!value) {
      value = frame(game, readAir(game, id, false, base, volume), ceilings[id % AREA]!)
      nodes.set(id, value)
    }
    return value
  }
  atm.flows.clear()
  for (const [id, event] of atm.events) if (atm.clock - event.at > 6) atm.events.delete(id)
  for (const id of w.media.keys()) if (id < AREA || id >= UPPER_AIR) active.add(id)
  for (const id of atm.jets.keys()) active.add(id)
  for (const id of atm.interfaces) active.add(id)
  for (const [id, spec] of atm.spaces) if (spec.tempC >= airActivation - 0.5) active.add(id)
  for (const id of detailedCells(s, false)) active.add(id)
  for (const id of s.deposits.keys()) active.add(id)
  let porous = false
  for (const p of surfaces(s).vents) {
    if (p.pore) porous = true
    p.gasRate = 0
    if (p.medium !== 'liquid') {
      p.rate = 0
      p.medium = 'gas'
      portMeter(p)
      p.message = p.opening ? '气压平衡' : '已关闭'
    }
    active.add(p.cell)
  }
  for (let y = 0; y < w.envTempGrid.length; y++) {
    const row = w.envTempGrid[y]!
    for (let x = 0; x < row.length; x++) {
      const t = row[x]!
      if (t > 25.02 || t < 19.98 || atm.map.wind || atm.map.base.tempC >= airActivation - 0.5)
        active.add(y * COLS + x)
    }
  }
  for (const id of active) {
    const a = node(id)
    if (a.air.volumeL <= 1e-7) continue
    let edges = graph.get(id)
    if (!edges) {
      edges = []
      for (const d of FACES) edges.push({ d, next: adjacent(s, id, d), panel: panelAt(s, id, d) })
      graph.set(id, edges)
    }
    for (const { next, d, panel: p } of edges) {
      if (next >= 0 && next < id && active.has(next)) continue
      const known = next < 0 ? undefined : nodes.get(next)
      const volume = next < 0 ? undefined : (known?.air.volumeL ?? gasVolume(w, next))
      const open = gasPassage(w, id, d, next, p, a.air.volumeL, volume)
      if (!open) continue
      const b =
        next < 0 ? frame(game, readAir(game, id, true, base), -1, true) : (known ?? node(next, volume))
      let conductance = open
      if (porous && p?.pore) {
        const gas = a.air.pressure >= b.air.pressure ? a.air : b.air
        let mu = 0
        for (const k in gas.fractions) mu += gas.fractions[k]! * FLUIDS[k]!.viscosity
        conductance *= permeability(p, mu, gas.density / 1000)
      }
      const link = request(a, b, d, conductance * areaFactor(s, d), next < 0, p)
      if (link) links.push(link)
    }
  }
  for (const { a, b, d, ab, ba, outside, panel } of links) {
    const forward = deliver(a, b, ab),
      back = deliver(b, a, ba)
    if (s.chemistry) {
      const id = s.chemistry.cell
      if (id === a.air.id || (!outside && id === b.air.id)) {
        const sign = id === a.air.id ? -1 : 1
        account(s, id, addMoles({}, a.air.fractions, forward), sign)
        account(s, id, addMoles({}, b.air.fractions, back), -sign)
      }
    }
    const net = forward - back
    record(a.flow, d, net)
    record(b.flow, opposite[d], -net)
    if (panel && (s.process || s.projects?.length)) {
      const sign = a.air.id === panel.cell ? 1 : -1
      crossing(s, panel, a.air.fractions, sign * forward, true)
      crossing(s, panel, b.air.fractions, -sign * back, true)
    }
    if (panel) panel.gasRate = (a.air.id === panel.cell ? net : -net) / MIX_STEP
    if (panel && panel.medium !== 'liquid') {
      panel.rate = panel.gasRate ?? 0
      panel.medium = 'gas'
      const sign = (a.air.id === panel.cell ? 1 : -1) / MIX_STEP
      portMeter(panel, a.air.fractions, sign * forward, b.air.fractions, -sign * back)
      panel.message = panel.rate > 0 ? '向外排气' : panel.rate < 0 ? '向内补气' : '气压平衡'
    }
    if (outside) {
      a.flow.outsideOut += forward
      a.flow.outsideIn += back
      add(atm.exported, a.air, forward)
      add(atm.imported, b.air, back)
      s.ledger.atmosphericHeat +=
        back * fluidEnthalpy(b.air.fractions, b.air.temp) -
        forward * fluidEnthalpy(a.air.fractions, a.air.temp)
    }
  }
  const baseCapacity = mixtureCapacity(atm.map.base.fractions)
  for (const n of nodes.values()) commit(game, n, ceilings, baseCapacity)
  clearReadings(game)
  for (const [id, n] of nodes)
    if ((w.media.get(id)?.tempC ?? n.air.temp) >= airActivation || s.deposits.has(id))
      reactCell(game, id, MIX_STEP, n.flow)
  s.active = nodes.size
  atm.jets.clear()
}
