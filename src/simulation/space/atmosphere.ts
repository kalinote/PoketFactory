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
  MIN_VENT_L,
} from '@/world/space/geometry'
import { surfaces } from '@/world/space/sections'
import { gasPassage, obstruction } from '@/world/space/links'
import { mixtureCapacity } from '../thermal/physics'
import {
  FRACTION_DIFFERENCE,
  airProperties,
  readAir,
  scaleMixture,
  storeAir,
  type AirSample,
} from '../environment/air'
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
  incoming?: Amounts
  vector: number[]
  rate: number
  receivedHeat: number
  flow: AirFlow
  pass: number
  windX: number
  windY: number
}
function frame(g: GameState, air: AirSample, roof: number, exterior = false, previous?: Node): Node {
  const atm = g.world.atmosphere
  const jet = exterior ? undefined : atm.jets.get(air.id)
  // An outdoor wind cannot drive a current under a sealed roof. Local
  // blowers, buoyancy and pressure gradients remain active inside.
  const wind = air.space.room === 0 && heightOf(air.id) > roof ? atm.map.wind : undefined
  let windX = 0,
    windY = 0
  if (wind || jet) {
    const x = (wind ? wind.speed * DX[wind.dir] : 0) + (jet ? jet.speed * DX[jet.dir] : 0)
    const y = (wind ? wind.speed * DY[wind.dir] : 0) + (jet ? jet.speed * DY[jet.dir] : 0)
    const factor = Math.min(0.09, 0.18 / (Math.abs(x) + Math.abs(y) || 1))
    windX = x * factor
    windY = y * factor
  }
  const pass = exterior ? 1 : obstruction(g.world, air.id)
  // Published flow readings belong to the display, not to the arena.
  const flow = idle
  if (!previous) return { air, rate: 0, receivedHeat: 0, flow, pass, windX, windY, vector: [] }
  previous.vector.length = 0
  previous.air = air
  previous.flow = flow
  previous.pass = pass
  previous.windX = windX
  previous.windY = windY
  previous.rate = previous.receivedHeat = 0
  return previous
}
function freshFlow() {
  return { incoming: 0, outgoing: 0, outsideIn: 0, outsideOut: 0, rise: 0, dx: 0, dy: 0 }
}
// Never publish or mutate the shared sentinel. Each cell gets its own
// reading before the first transfer, external exchange or reaction.
const idle = Object.freeze(freshFlow())
function add(map: Amounts, sample: AirSample, n: number) {
  for (const key in sample.fractions) map[key] = (map[key] ?? 0) + n * (sample.fractions[key] ?? 0)
}
function deliver(source: Node, target: Node, request: number, keys: string[]) {
  const n =
    request * (source.rate > 0.95 * source.air.amountSL ? (0.95 * source.air.amountSL) / source.rate : 1)
  if (!(n > 0)) return 0
  source.flow.outgoing += n
  target.flow.incoming += n
  const parts = source.air.ordered
  const flux = target.vector
  // A batch-local index is valid only when the complete key order of
  // both samples matches the background. Materialize the exact prefix
  // before admitting a differently ordered or rare species.
  if (!target.incoming && parts?.length && target.air.ordered?.length) {
    for (let i = 0; i < parts.length; i++) flux[i] = (flux[i] ?? 0) + n * parts[i]!
  } else {
    const stock = (target.incoming ??= {})
    for (let i = 0; i < flux.length; i++) stock[keys[i]!] = flux[i]!
    flux.length = 0
    add(stock, source.air, n)
  }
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

// Source and receiver order is the original face order. The rate table
// only owns scratch data until commit. AirFlow objects held by the HUD
// are always fresh, even when the same slot is reused in the next batch.
class FluxTable {
  length = 0
  a: Node[] = []
  b: Node[] = []
  panel: (Panel | undefined)[] = []
  rates = new Float64Array(0)
  push(a: Node, b: Node, d: Face, ab: number, ba: number, outside: boolean, panel?: Panel) {
    const i = this.length++,
      offset = i * 3
    if (offset >= this.rates.length) {
      const next = new Float64Array(Math.max(192, this.rates.length * 2))
      next.set(this.rates)
      this.rates = next
    }
    this.a[i] = a
    this.b[i] = b
    this.panel[i] = panel
    this.rates[offset] = outside ? d + 6 : d
    this.rates[offset + 1] = ab
    this.rates[offset + 2] = ba
  }
  clear() {
    if (this.rates.length > 768 && this.length * 12 < this.rates.length) this.rates = new Float64Array(0)
    this.length = this.a.length = this.b.length = this.panel.length = 0
  }
}

function compositionDiff(a: Amounts, b: Amounts) {
  if (a === b) return false
  for (const k in a) if (Math.abs((a[k] ?? 0) - (b[k] ?? 0)) > FRACTION_DIFFERENCE) return true
  for (const k in b) if (!a[k] && (b[k] ?? 0) > FRACTION_DIFFERENCE) return true
  return false
}
function request(links: FluxTable, a: Node, b: Node, d: Face, open: number, outside: boolean, panel?: Panel) {
  const l = a.air,
    r = b.air
  const pass = open * Math.min(a.pass, b.pass)
  if (!pass) return
  const diff = l.pressure - r.pressure
  if (
    !a.windX &&
    !a.windY &&
    !b.windX &&
    !b.windY &&
    l.nearBase &&
    r.nearBase &&
    Math.abs(diff) <= 0.00009 &&
    Math.abs(l.temp - r.temp) <= 0.02
  )
    return
  const v = Math.min(l.volumeL, r.volumeL)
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
  const gradient =
    Math.abs(l.temp - r.temp) > 0.02 ||
    (!(l.nearBase && r.nearBase) && compositionDiff(l.fractions, r.fractions))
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
  if (a.flow === idle) a.flow = freshFlow()
  if (b.flow === idle) b.flow = freshFlow()
  a.rate += ab
  b.rate += ba
  links.push(a, b, d, ab, ba, outside, panel)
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
function commit(game: GameState, node: Node, ceilings: Int16Array, baseCapacity: number, keys: string[]) {
  const air = node.air
  let flow = node.flow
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
  if (flow === idle) flow = node.flow = freshFlow()
  const left = Math.max(0, air.amountSL - flow.outgoing)
  let stock: Amounts
  if (node.vector.length) {
    // Same multiply, then same addition as scaleMixture + sparse input.
    // Every component on both sides was checked before packing the prefix.
    stock = {}
    for (let i = 0; i < node.vector.length; i++) stock[keys[i]!] = air.ordered![i]! * left + node.vector[i]!
  } else {
    stock = scaleMixture(air.fractions, left)
    for (const k in node.incoming) stock[k] = (stock[k] ?? 0) + (node.incoming[k] ?? 0)
  }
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
// IDs have a sparse band for each occupied storey. Within a band the
// slot plus one is an index, never a physical value or a saved material ID.
// Iteration follows first discovery, not slot number or Z order.
class Cells {
  size = 0
  ids: number[] = []
  private bands: (Uint32Array | undefined)[] = []
  private touched: number[] = []
  add(id: number) {
    const z = Math.floor(id / AREA)
    let band = this.bands[z]
    if (!band) {
      this.bands[z] = band = new Uint32Array(AREA)
      this.touched.push(z)
    }
    const xy = id % AREA
    if (band[xy]) return
    this.ids[this.size++] = id
    band[xy] = this.size
  }
  index(id: number) {
    return (this.bands[Math.floor(id / AREA)]?.[id % AREA] ?? 0) - 1
  }
  has(id: number) {
    return this.index(id) >= 0
  }
  clear() {
    for (const z of this.touched) this.bands[z]!.fill(0)
    if (this.touched.length > Math.max(4, this.size / 64)) {
      this.bands = []
      this.touched.length = 0
    }
    if (this.ids.length > Math.max(256, this.size * 2)) this.ids.length = this.size
    this.size = 0
  }
}
class Nodes extends Cells {
  pool: Node[] = []
  get(id: number) {
    const i = this.index(id)
    return i >= 0 ? this.pool[i] : undefined
  }
  release(game: GameState) {
    const base = game.world.atmosphere.map.base
    for (let i = 0; i < this.size; i++) {
      const n = this.pool[i]!
      n.air.space = base
      n.air.fractions = base.fractions
      n.incoming = undefined
      // The pooled node must not retain unusually wide transient mixtures.
      if (n.vector.length > 64) n.vector = []
      if (n.air.ordered && n.air.ordered.length > 64) n.air.ordered = []
    }
    if (this.pool.length > Math.max(128, this.size * 2)) this.pool.length = this.size
    this.clear()
  }
}
function blankGraph(s: Space) {
  return {
    revision: s.revision,
    panels: s.panels,
    size: s.panels.size,
    min: s.minZ,
    max: s.maxZ,
    faces: new Map<number, AirEdge[]>(),
    links: new FluxTable(),
    nodes: new Nodes(),
    active: new Cells(),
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
  return graph
}

/** Two passes over active faces. Normalise all simultaneous requests from
 * each source before any inventory changes. The sky is an actual boundary. */
export function mixSpatialAir(game: GameState) {
  const s = game.world.space
  const ceilings = skyLimits(game)
  const { faces: graph, links, nodes, active } = airGraph(s)
  try {
    solveAir(game, nodes, active, ceilings, graph, links)
  } finally {
    links.clear()
    if (graph.size > Math.max(256, active.size * 4)) graph.clear()
    active.clear()
    nodes.release(game)
  }
}

function solveAir(
  game: GameState,
  nodes: Nodes,
  active: Cells,
  ceilings: Int16Array,
  graph: Map<number, AirEdge[]>,
  links: FluxTable,
) {
  const w = game.world,
    s = w.space,
    atm = w.atmosphere
  const base = airProperties(atm.map.base.fractions)
  const bare = !atm.spaces.size && !s.deposits.size && !s.grains.size
  function node(id: number, volume?: number) {
    let value = nodes.get(id)
    if (!value) {
      const previous = nodes.pool[nodes.size]
      const air = readAir(game, id, false, base, volume, previous?.air)
      value = frame(game, air, ceilings[id % AREA]!, false, previous)
      nodes.pool[nodes.size] = value
      nodes.add(id)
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
  for (let i = 0; i < active.size; i++) {
    const id = active.ids[i]!
    const a = node(id)
    if (a.air.volumeL <= MIN_VENT_L) continue
    let edges = graph.get(id)
    if (!edges) {
      edges = []
      for (const d of FACES) edges.push({ d, next: adjacent(s, id, d), panel: panelAt(s, id, d) })
      graph.set(id, edges)
    }
    for (let j = 0; j < edges.length; j++) {
      const { next, d, panel: p } = edges[j]!
      if (next >= 0 && next < id && active.has(next)) continue
      const known = next < 0 ? undefined : nodes.get(next)
      const volume = next < 0 ? undefined : (known?.air.volumeL ?? gasVolume(w, next))
      // No room boundary, bed or panel can obstruct these faces.
      // An upper liquid may still seal or reduce a vertical aperture.
      const open =
        bare &&
        !p &&
        volume !== undefined &&
        volume >= MIN_VENT_L &&
        (d < 4 || !s.liquids.has(d === UP ? next : id))
          ? 1
          : gasPassage(w, id, d, next, p, a.air.volumeL, volume)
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
      request(links, a, b, d, conductance * areaFactor(s, d), next < 0, p)
    }
  }
  for (let i = 0; i < links.length; i++) {
    const a = links.a[i]!,
      b = links.b[i]!,
      panel = links.panel[i]
    const offset = i * 3,
      dir = links.rates[offset]!,
      outside = dir >= 6,
      d = (outside ? dir - 6 : dir) as Face
    const ab = links.rates[offset + 1]!,
      ba = links.rates[offset + 2]!
    const forward = deliver(a, b, ab, base.keys),
      back = deliver(b, a, ba, base.keys)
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
  for (let i = 0; i < nodes.size; i++) commit(game, nodes.pool[i]!, ceilings, baseCapacity, base.keys)
  clearReadings(game)
  for (let i = 0; i < nodes.size; i++) {
    const id = nodes.ids[i]!,
      n = nodes.pool[i]!
    if ((w.media.get(id)?.tempC ?? n.air.temp) >= airActivation || s.deposits.has(id))
      reactCell(game, id, MIX_STEP, n.flow === idle ? freshFlow() : n.flow)
  }
  s.active = nodes.size
  atm.jets.clear()
}
