import { pressureFaces, restingFloors, restingLiquids, differs as different } from './regions'
import { crossing } from './process'
import { hydro, aboveColumn, surface } from './head'
export { facePressure, surface } from './head'
import { landing } from '@/world/space/drop'
import { backwash, carryGrains, stepParticles, type Transfer } from './particles'
import { inserts, permeability } from '@/data/interfaces'
import { measure, accumulate, finish } from './current'
import { drive, transfer, landingHead, type Momentum } from './momentum'
import { stepChannels, detailedCells, coalesced, openColumn } from './channel'
import { hydraulicsAtRest } from './rest'
import { fluidEnthalpy } from '../fluid/balance'
import { portMeter } from './meter'
import type { Amounts } from '@/core/types/material'
import type { Face, LiquidCurrent, Panel } from '@/core/types/space'
import type { GameState, WorldState } from '@/core/types/game'
import { DIRECTIONS } from '@/core/directions'
import { METRIC, stepLength, faceSpeedMS } from '@/data/scale'
import { AREA } from '@/data/atmosphere'
import { ROWS, P_ATM_BAR } from '@/data/balance'
import {
  adjacent,
  cellVolume,
  depositAt,
  siteOf,
  DOWN,
  faceKey,
  gasVolume,
  MIN_VENT_L,
  heightOf,
  lakeCell,
  opposite,
  panelAt,
  solid,
  UP,
  liquidAt,
} from '@/world/space/geometry'
import { surfaces } from '@/world/space/sections'
import { aperture, clearFace, slot, gasLink, roomOpening, submerged } from '@/world/space/links'
import {
  addLiquid,
  bookBoundary,
  recordLiquid,
  replaceLayer,
  sampleLiquid,
  sampleSlit,
  takeLiquid,
  type Sample,
} from './matter'
import { addAmounts, GRAVITY_BAR, hydraulic, layer, liquidHead, mobility, scaled } from '../fluid/liquids'
import { lake as reservoir } from '../environment/boundaries'
import { FLUIDS } from '@/data/fluids'
import {
  type AirSample,
  airStock,
  column,
  readAir,
  scaleMixture,
  commitAirStock,
  storeAir,
} from '../environment/air'
import { gasPressure, mixedTemperature } from '../thermal/physics'

// The renewable lake is a boundary condition. Open space has no default fluid.
const lake = layer(reservoir.background.fractions, reservoir.refillC ?? 20)
const lakeSource: Sample = { ...lake, available: Infinity }
const EPS = 1e-8
const gasDirs = [4, 0, 1, 2, 3, 5] as const

type Pocket = Pick<AirSample, 'id' | 'amountSL' | 'temp' | 'fractions' | 'volumeL' | 'pressure'>
function moveGas(g: GameState, a: Pocket, b: Pocket, liters: number) {
  if (!a.amountSL || !a.volumeL || b.volumeL <= EPS) return
  const n = liters >= a.volumeL - EPS ? a.amountSL : (a.amountSL * liters) / a.volumeL
  const add = scaleMixture(a.fractions, n)
  const stock = scaleMixture(b.fractions, b.amountSL)
  const temp = mixedTemperature(b.temp, stock, a.temp, add, 1)
  for (const k in add) stock[k] = (stock[k] ?? 0) + (add[k] ?? 0)
  commitAirStock(g, b.id, stock, temp)
  storeAir(g, a.id, Math.max(0, a.amountSL - n), a.fractions, a.temp)
}

// Follow the return path above a submerged horizontal passage. Moving a
// column by dV opens dV of headspace upstream. Displace that much ambient
// gas back through exposed faces, never across an intervening wall or water seal.
function ventPath(g: GameState, from: number, to: number) {
  const w = g.world,
    s = w.space
  if (from < 0 || to < 0) return false
  const af = siteOf(from),
    bt = siteOf(to)
  const d = bt.x > af.x ? 1 : bt.x < af.x ? 3 : bt.y > af.y ? 2 : 0
  let a = from,
    b = to
  while (a >= 0 && b >= 0) {
    const az = heightOf(a),
      bz = heightOf(b)
    if (az === bz && gasLink(w, a, d, b) > 0 && !panelAt(s, a, d)) {
      return true
    }
    if (az <= bz) {
      if (panelAt(s, a, UP) || !gasLink(w, a, UP)) return false
      a = adjacent(s, a, UP)
    }
    if (az >= bz) {
      if (panelAt(s, b, UP) || !gasLink(w, b, UP)) return false
      b = adjacent(s, b, UP)
    }
  }
  return false
}

function openSpace(w: WorldState, id: number, closing = -1) {
  let largest = 0,
    outlet = -1
  for (const d of gasDirs) {
    const other = adjacent(w.space, id, d)
    if (other < 0 || other === closing || panelAt(w.space, id, d) || !gasLink(w, id, d, other)) continue
    const room = gasVolume(w, other)
    if (room > largest) {
      largest = room
      outlet = other
      if (room >= cellVolume(w, other)) break
    }
  }
  return outlet
}

// Shared by the simultaneous inlet allocator and the final debit.
function compressedRoom(air: Pick<AirSample, 'pressure' | 'volumeL'>, maxAbs: number) {
  return Math.max(0, air.volumeL - Math.max(MIN_VENT_L, (air.volumeL * air.pressure) / Math.max(EPS, maxAbs)))
}
export function receivingRoom(g: GameState, id: number, maxAbs: number) {
  const air = readAir(g, id)
  return !air.amountSL || openSpace(g.world, id) >= 0 ? air.volumeL : compressedRoom(air, maxAbs)
}

type Column = ReturnType<typeof surface>
interface InletPlan {
  column: Column
  room: number
  upper?: { column: Column; pressure: number }
}

// Plan both portions of a stroke before committing any of the competing
// ports. The lift is paid once, even when someone else fills the last film.
export function planInlet(game: GameState, column: Column, absolute: number, lift: number): InletPlan {
  const w = game.world,
    id = column.id
  const pressure = absolute - column.column
  const room = receivingRoom(game, id, pressure)
  const plan: InletPlan = { column, room }
  // Several small simultaneous requests can reach the next storey
  // together, even if no individual request fills this one.
  if (room < gasVolume(w, id) - EPS) return plan
  const next = aboveColumn(w, id)
  if (next < 0) return plan
  const atTop = pressure - (lift * room) / cellVolume(w, id)
  const upper = surface(game, next)
  if (upper.id !== next || atTop <= upper.head) return plan
  plan.upper = { column: upper, pressure: atTop }

  // The lower cell is about to be full, so it cannot vent the upper one.
  // If its air can only escape upward, the two gas stocks share a single
  // compression allowance. Use the same heat-capacity mix as moveGas.
  const top = readAir(game, next)
  const limit = atTop - upper.column
  if (openSpace(w, next, id) >= 0) plan.room += top.volumeL
  else if (openSpace(w, id) === next) {
    const bottom = readAir(game, id)
    const n = bottom.amountSL + top.amountSL
    const volumeL = room + top.volumeL
    const temp = mixedTemperature(top.temp, airStock(top), bottom.temp, airStock(bottom), 1)
    plan.room = n ? compressedRoom({ volumeL, pressure: gasPressure(n, volumeL, temp) }, limit) : volumeL
  } else plan.room += top.amountSL ? compressedRoom(top, limit) : top.volumeL
  return plan
}

// The displaced air can leave by an open face, or compress in the same
// cell. A real liquid seal is never crossed by this local displacement.
export function reserveVolume(game: GameState, id: number, liters: number, maxAbs: number, returnTo = -1) {
  const w = game.world
  if (id < 0 || !(liters > 0) || solid(w, id)) return 0
  const air = readAir(game, id)
  let amount = Math.min(liters, air.volumeL)
  if (!(amount > 0)) return 0
  if (air.amountSL > 0) {
    const routed = returnTo >= 0 && heightOf(returnTo) !== heightOf(id) && returnTo % AREA === id % AREA
    // The released volume upstream accepts the parcel over a verified
    // open path. Do not park a litre of return air in a microlitre film.
    const through = returnTo >= 0 && (routed || ventPath(game, returnTo, id)) && gasVolume(w, returnTo) > EPS
    const outlet = through ? returnTo : openSpace(w, id)
    if (outlet >= 0) {
      // Empty a closing face while its vent is still open. Otherwise a
      // returned fraction of a simultaneous flow could seal the last gas in.
      const sweep = air.volumeL - amount < MIN_VENT_L ? air.volumeL : amount
      moveGas(game, air, readAir(game, outlet), sweep)
    } else {
      // Isothermal compression: p0 V0 = p1 V1. Leave a real gas pocket.
      amount = Math.min(amount, compressedRoom(air, maxAbs))
      if (!(amount > 0)) return 0
    }
  }
  const current = readAir(game, id)
  storeAir(game, id, current.amountSL, current.fractions, current.temp)
  return amount
}
function receiveLiquid(
  game: GameState,
  id: number,
  fluids: Amounts,
  total: number,
  liters: number,
  temp: number,
  maxAbs: number,
  returnTo = -1,
) {
  if (!Number.isFinite(temp)) return 0
  const amount = reserveVolume(game, id, liters, maxAbs, returnTo)
  if (amount > 0) addLiquid(game.world.space, id, fluids, temp, amount / total)
  return amount
}

/** A finite feed. Both sandbox pours and inlets enter through this path. */
export function injectLiquid(
  game: GameState,
  id: number,
  fluids: Amounts,
  temp: number,
  absolute: number,
  limit = Infinity,
  initial?: ReturnType<typeof surface>,
) {
  const w = game.world
  if (solid(w, id) || !Number.isFinite(absolute) || !Number.isFinite(temp) || temp < -273 || temp > 10000)
    return 0
  let total = 0
  for (const [key, value] of Object.entries(fluids)) {
    if (FLUIDS[key]?.kind !== 'liquid' || !Number.isFinite(value) || value < 0) return 0
    total += value
  }
  if (!(total > 0 && Number.isFinite(total))) return 0
  const column = initial ?? surface(game, id)
  if (column.head >= absolute) return 0
  const amount = receiveLiquid(
    game,
    column.id,
    fluids,
    total,
    Math.min(total, limit),
    temp,
    absolute - column.column,
  )
  recordLiquid(w.space, 'in', fluids, amount, total, temp, id)
  return amount
}

// All ports use the head at the start of the batch. reserveVolume still
// checks live gas volume and back-pressure before every actual debit.
export function injectColumn(
  game: GameState,
  base: number,
  fluids: Amounts,
  temp: number,
  absolute: number,
  amount: number,
  plan = planInlet(game, surface(game, base), absolute, liquidHead(fluids)),
) {
  amount = Math.min(
    amount,
    plan.room,
    Object.values(fluids).reduce((sum, n) => sum + n, 0),
  )
  const { column, upper } = plan
  const accepted = injectLiquid(game, base, fluids, temp, absolute, amount, column)
  if (!upper || amount - accepted <= EPS || gasVolume(game.world, column.id) > EPS) return accepted
  if (aboveColumn(game.world, column.id) !== upper.column.id) return accepted
  return (
    accepted +
    injectLiquid(game, upper.column.id, fluids, temp, upper.pressure, amount - accepted, upper.column)
  )
}

interface Flow {
  dir: Face
  wetSection?: number
  from: number
  to: number
  amount: number
  maxAbs: number
  counter: boolean
  impulse?: { key: number; factor: number }
  sample: Sample
  panel?: Panel
  sign: number
}
function distribute(game: GameState, flows: Flow[], dt: number) {
  const w = game.world,
    s = w.space
  const grains: Transfer[] = []
  const outgoing = new Map<Amounts, number>(),
    incoming = new Map<number, number>()
  for (const f of flows) {
    if (f.from >= 0) outgoing.set(f.sample.fluids, (outgoing.get(f.sample.fluids) ?? 0) + f.amount)
    if (f.to >= 0) incoming.set(f.to, (incoming.get(f.to) ?? 0) + f.amount)
  }
  for (const [id, requested] of incoming) incoming.set(id, Math.min(1, gasVolume(w, id) / requested))
  // Each layer has a separate quota. Debit all donors before crediting
  // any recipient so incoming parcels cannot pass through in this step.
  for (const f of flows) {
    const supply = outgoing.get(f.sample.fluids)
    const wanted = f.amount * Math.min(1, supply ? f.sample.liters / supply : 1, incoming.get(f.to) ?? 1)
    f.amount = f.from < 0 ? wanted : takeLiquid(game, f.from, f.sample, wanted)
  }
  for (const f of flows) {
    const n = f.amount
    if (!n) continue
    const { fluids, liters, temp } = f.sample
    const moved =
      f.to < 0 ? n : receiveLiquid(game, f.to, fluids, liters, n, temp, f.maxAbs, f.counter ? f.from : -1)
    if (f.from < 0) {
      s.ledger.lakeIn += moved
      s.ledger.carriedIn += (fluidEnthalpy(fluids, temp) * moved) / liters
      addAmounts(s.materials.in, fluids, moved / liters)
    } else if (moved < n) addLiquid(s, f.from, fluids, temp, (n - moved) / liters)
    if (f.to < 0) {
      s.ledger.lakeOut += moved
      s.ledger.carriedOut += (fluidEnthalpy(fluids, temp) * moved) / liters
      addAmounts(s.materials.out, fluids, moved / liters)
    }
    if (f.panel) {
      f.panel.rate = (f.panel.rate ?? 0) + (f.sign * moved) / dt
      f.panel.medium = 'liquid'
      if (s.process || s.projects?.length) crossing(s, f.panel, fluids, (f.sign * moved) / liters)
      portMeter(f.panel, fluids, (f.sign * moved) / dt / liters, undefined, 0, true)
      f.panel.message = !moved ? '液位平衡' : f.sign > 0 ? '向外排液' : '向内进液'
    }
    if (moved > EPS) {
      if (s.grains.has(f.from))
        grains.push({
          from: f.from,
          to: f.to,
          panel: f.panel,
          group: f.sample.group,
          fraction: moved / liters,
        })
      if (f.impulse && s.momentum) {
        const { key, factor } = f.impulse
        s.momentum.set(key, (s.momentum.get(key) ?? 0) + factor * moved)
      }
      for (const id of [f.from, f.to]) {
        if (id < 0) continue
        const entering = id === f.to
        const side = entering ? (f.panel?.fitting === 'spill' ? UP : opposite[f.dir]) : f.dir
        const rate = (entering ? moved : -moved) / dt
        const ms = s.scale === METRIC && f.wetSection ? faceSpeedMS(rate, side, f.wetSection) : undefined
        s.currents.set(id, measure(s.currents.get(id), side, rate, undefined, ms))
      }
      if (f.from >= 0) s.flows.set(f.from, (s.flows.get(f.from) ?? 0) - moved / dt)
      if (f.to >= 0) s.flows.set(f.to, (s.flows.get(f.to) ?? 0) + moved / dt)
    }
  }
  if (grains.length) carryGrains(game, grains)
}

// Equal-volume exchange also works for two completely full cells. This
// is a local swap across one open face, so neither gas pocket changes.
function swap(g: GameState, from: number, to: number, a: Sample, b: Sample, amount: number) {
  const n = Math.min(amount, a.available, b.available)
  if (n <= EPS) return
  const s = g.world.space
  // Both samples were taken at this face immediately before exchange.
  // Compatible liquids stay in one layer per cell. Commit each mixed
  // layer once, with the heat capacities of the retained and incoming
  // volumes, instead of creating and sorting two intermediate layers.
  if (a.group === b.group) {
    const mix = (id: number, out: Sample, incoming: Sample) => {
      const old = s.liquids.get(id)!.layers.find((l) => l.fluids === out.fluids)!
      const keep = 1 - n / out.liters
      const take = n / incoming.liters
      const fluids = scaled(out.fluids, keep)
      addAmounts(fluids, incoming.fluids, take)
      const heat = incoming.capacity * take
      const temp = out.temp + ((incoming.temp - out.temp) * heat) / (out.capacity * keep + heat)
      replaceLayer(s, id, old, fluids, temp)
    }
    mix(from, a, b)
    mix(to, b, a)
    return
  }
  takeLiquid(g, from, a, n, true)
  takeLiquid(g, to, b, n, true)
  addLiquid(s, to, a.fluids, a.temp, n / a.liters)
  addLiquid(s, from, b.fluids, b.temp, n / b.liters)
}
// A wetted standpipe has a liquid seal. The pressure at the lower tip
// includes the real fall, and must overcome the receiving column. All
// branches sharing one intake compete for the parcel above their sill.
function downcomers(g: GameState, dt: number, requests: Flow[]) {
  const w = g.world,
    s = w.space
  const branches = new Map<Amounts, Flow[]>()
  for (const p of surfaces(s).drops) {
    const from = p.cell,
      to = landing(w, p)
    const h = p.height * cellVolume(w, from)
    const sample = sampleLiquid(s, from, h)
    p.message = !p.opening
      ? '已关闭'
      : to < 0
        ? '落液通路受阻 · 检查下方净空'
        : !sample
          ? '未到堰高'
          : gasVolume(w, to) <= EPS
            ? '下层已满'
            : '下层背压过高'
    if (!p.opening || to < 0 || !sample || gasVolume(w, to) <= EPS) continue
    const head = sample.density * GRAVITY_BAR
    const abs = surface(g, from, p.height).head + (1 + p.height) * head
    const available = (abs - surface(g, to).head) / head
    if (available <= 0) continue
    // Effective throat 10 cm², discharge in L/s.
    const amount =
      (dt * p.opening * Math.sqrt(2 * 9.81 * available) * mobility(sample.viscosity)) / Math.sqrt(p.thickness)
    const candidates = branches.get(sample.fluids) ?? []
    candidates.push({ dir: p.dir, from, to, panel: p, sign: 1, counter: false, amount, sample, maxAbs: abs })
    branches.set(sample.fluids, candidates)
  }
  for (const group of branches.values()) {
    group.sort((a, b) => a.sample.available - b.sample.available)
    let total = 0
    for (let i = 0; i < group.length; i++) {
      const f = group[i]!
      total += f.amount
      if (total > f.sample.available) {
        const scale = f.sample.available / total
        for (let j = 0; j <= i; j++) group[j]!.amount *= scale
        total = f.sample.available
      }
    }
    requests.push(...group)
  }
}
function fall(g: GameState, dt: number, previous: Momentum, floors?: Set<number>) {
  const w = g.world,
    s = w.space
  const requests: Flow[] = []
  if (surfaces(s).drops.length) downcomers(g, dt, requests)
  // Order and orientation are independent of the order in which tiles were filled.
  const ids = detailedCells(s, true, floors).sort((a, b) => heightOf(a) - heightOf(b) || a - b)
  for (const id of ids) {
    const below = adjacent(s, id, DOWN)
    if (below < 0 || solid(w, below) || !roomOpening(w, id, below, DOWN)) continue
    const panel = panelAt(s, id, DOWN)
    const open = aperture(panel) * clearFace(w, id, DOWN, below, panel)
    if (!open) continue
    const lip = panel && inserts[panel.fitting]?.raised ? panel.height : 0
    const sample = sampleLiquid(s, id, lip * cellVolume(w, id))
    if (!sample) continue
    const room = gasVolume(w, below)
    const cap = cellVolume(w, id)
    const speed = permeability(panel, sample.viscosity, sample.density) * mobility(sample.viscosity)
    if (room <= EPS) {
      // Resolve swaps after the pending transfers to keep their snapshots intact.
      continue
    }
    const head = GRAVITY_BAR * sample.density
    const p = surface(g, id, lip).head + (panel && inserts[panel.fitting] ? 0 : head)
    const limit = Math.max(0, Math.min(1, (p - readAir(g, below).pressure) / head))
    if (!limit) continue
    // Falling through consecutive open layers accelerates an existing
    // stream. A dry face, closed floor or back pressure breaks the chain.
    const arriving = previous.get(faceKey(s, id, UP)) ?? 0
    const falling = Math.hypot(3, Math.min(6, arriving))
    requests.push({
      dir: DOWN,
      wetSection: open,
      impulse: { key: faceKey(s, id, DOWN), factor: 1 / (cap * dt) },
      from: id,
      to: below,
      amount: Math.min(sample.available, room, dt * falling * open * limit * cap * speed),
      sample,
      maxAbs: p,
      counter: !panel,
      panel,
      sign: id === panel?.cell ? 1 : -1,
    })
  }
  distribute(g, requests, dt)
  for (const id of ids) {
    const below = adjacent(s, id, DOWN)
    if (!s.liquids.has(below) || gasVolume(w, below) > EPS) continue
    const panel = panelAt(s, id, DOWN)
    const open = aperture(panel) * clearFace(w, id, DOWN, below, panel) * roomOpening(w, id, below, DOWN)
    if (!open) continue
    const a = sampleLiquid(
        s,
        id,
        panel && inserts[panel.fitting]?.raised ? panel.height * cellVolume(w, id) : 0,
      ),
      b = sampleLiquid(s, below, 0, true)
    if (!a || !b || a.fluids === b.fluids) continue
    const mixing =
      open * permeability(panel, Math.max(a.viscosity, b.viscosity), Math.max(a.density, b.density))
    if (a.group === b.group) {
      // Diffusion within a continuous miscible column, even at equal heads.
      if (different(a, b))
        swap(g, id, below, a, b, Math.min(0.5, dt * 0.6) * mixing * Math.min(a.liters, b.liters))
    } else if (a.density > b.density) {
      swap(g, id, below, a, b, dt * mixing * cellVolume(w, id) * mobility(Math.max(a.viscosity, b.viscosity)))
    }
  }
}

// Pressure waves travel faster than the 5 Hz ambient mixing clock. At a
// moving surface, relax excess pressure across adjacent unobstructed faces.
// Advect actual parcels (including sensible heat), never average inventories
// across a valve. A newly exposed sliver of gas limits its own exchange.
function relaxSurface(g: GameState, dt: number, quiet?: Set<number>) {
  const w = g.world,
    s = w.space
  const ids = new Set<number>()
  for (const id of detailedCells(s, false, quiet)) {
    if (gasVolume(w, id) > EPS) ids.add(id)
    const up = adjacent(s, id, UP)
    if (up >= 0 && gasVolume(w, up) > EPS && !panelAt(s, id, UP)) ids.add(up)
  }
  const speed = 1 - Math.exp(-dt * 60)
  // Reuse a pressure sample until this particular pair has moved gas.
  // Other faces must still observe changes earlier in the same pass.
  if (!ids.size) return
  const samples = new Map<number, Pocket>()
  const sample = (id: number) => {
    let air = samples.get(id)
    if (!air) {
      if (!s.enabled && w.level === 0) air = readAir(g, id)
      else {
        const location = column(g, id),
          local = w.media.get(id),
          volumeL = gasVolume(w, id)
        const amountSL = local?.amountSL ?? volumeL * (location.amountSL / location.volumeL)
        const temp = local?.tempC ?? location.tempC
        air = {
          id,
          volumeL,
          amountSL,
          temp,
          fractions: amountSL > 0 ? (local?.fractions ?? location.fractions) : {},
          pressure: gasPressure(amountSL, volumeL, temp),
        }
      }
      samples.set(id, air)
    }
    return air
  }
  for (const { id, other, dir } of pressureFaces(s, ids)) {
    const a = sample(id),
      b = sample(other)
    const dp = a.pressure - b.pressure
    if (Math.abs(dp) < 1e-5) continue
    const pass = gasLink(w, id, dir, other)
    if (!pass) continue
    const src = dp > 0 ? a : b,
      dst = dp > 0 ? b : a
    // A nearly covered cell must follow the pressure of its open
    // headspace before the next hydraulic solve. A delayed response here
    // would amplify tiny changes each time the surface crosses a voxel.
    const damping =
      dir >= UP && Math.min(a.volumeL, b.volumeL) < 0.1 * Math.max(a.volumeL, b.volumeL) ? 1 : speed
    samples.delete(id)
    samples.delete(other)
    moveGas(
      g,
      src,
      dst,
      (((pass * damping * Math.abs(dp)) / src.pressure) * src.volumeL * dst.volumeL) /
        (src.volumeL + dst.volumeL),
    )
  }
}
function levelLiquids(
  g: GameState,
  dt: number,
  previous: Momentum,
  rest?: ReturnType<typeof restingLiquids>,
) {
  const w = g.world,
    s = w.space,
    requests: Flow[] = []
  const heads = new Map<number, ReturnType<typeof surface>>()
  function head(id: number) {
    let info = heads.get(id)
    if (!info) {
      info = surface(g, id)
      const landing = s.momentum?.get(faceKey(s, id, UP))
      if (landing && info.depth < 1) {
        const density = s.liquids.get(id)?.layers.at(-1)?.density ?? 0
        info.head += landingHead(landing, 1 - info.depth) * density * GRAVITY_BAR
      }
      heads.set(id, info)
    }
    return info
  }
  const done = new Set<number>()
  function link(id: number, d: Face) {
    const other = adjacent(s, id, d)
    const lake = other >= 0 && lakeCell(w, other)
    if (other < 0 || (!lake && solid(w, other)) || coalesced(s, id, other)) return
    const key = faceKey(s, id, d)
    if (done.has(key)) return
    done.add(key)
    const panel = s.panels.get(key)
    const open = aperture(panel) * roomOpening(w, id, other, d) * clearFace(w, id, d, other, panel)
    if (!open) return
    const a = head(id)
    const b = lake
      ? {
          source: -1,
          id: -1,
          pressure: P_ATM_BAR,
          depth: 1,
          column: lakeSource.density * GRAVITY_BAR,
          head: P_ATM_BAR + lakeSource.density * GRAVITY_BAR,
        }
      : head(other)
    const cap = cellVolume(w, id),
      otherCap = cellVolume(w, other)
    const bed = Math.max(depositAt(s, id) / cap, depositAt(s, other) / otherCap)
    const threshold = panel ? Math.max(slot(panel).lo, bed) : bed
    const atHeight = (base: number, level: typeof a) =>
      level.id === -1
        ? level.pressure + (1 - threshold) * level.column
        : threshold === 0
          ? level.head
          : level.head - hydro(w, base, 0) + hydro(w, base, threshold)
    let diff = atHeight(id, a) - atHeight(other, b)
    // An unobstructed common headspace has one free-surface pressure for
    // the slower hydraulic solve. A local vent transient moves gas first.
    // A wall, closed valve or liquid seal still transmits the full backpressure.
    if (!lake && Math.abs(a.pressure - b.pressure) > 1e-9 && ventPath(g, a.id, b.id)) {
      diff -= a.pressure - b.pressure
    }
    const orientation = d === 1 || d === 2 ? 1 : -1
    // Legacy reservoirs impose a fixed head and contain no moving donor.
    // Carrying inertia across that boundary would pump liquid above its sill.
    const prior = lake ? 0 : (previous.get(key) ?? 0) * orientation
    // A perforated plate dissipates incoming momentum locally. The
    // orifice discharge uses pressure head and actual wetted area once.
    const insert = panel && inserts[panel.fitting]
    const velocity = insert
      ? (Math.sign(diff) * Math.sqrt((2 * 9.81 * Math.abs(diff)) / GRAVITY_BAR)) / stepLength(s)
      : drive(prior, diff / GRAVITY_BAR, dt)
    if (Math.abs(velocity) < 1e-8) return
    const src = velocity > 0 ? a : b,
      dst = velocity > 0 ? b : a
    const from = velocity > 0 ? id : other
    if (src.depth <= threshold) return
    const wet = src.depth - threshold
    if (!lake && dst.depth <= EPS && wet < 1e-4 && !panel) return
    const floor = cellVolume(w, from)
    const base = threshold * floor
    // A free face spans all exposed layers. A valve samples its own height.
    const parts: { part: Sample; share: number }[] = []
    if (src.source === -1) parts.push({ part: lakeSource, share: 1 })
    else if (panel?.span) {
      parts.push(...sampleSlit(s, from, base, slot(panel).hi * floor))
    } else if (panel || s.liquids.get(from)?.layers.length === 1) {
      const part = sampleLiquid(s, from, base)
      if (part) parts.push({ part, share: 1 })
    } else {
      let start = depositAt(s, from)
      for (const l of s.liquids.get(from)?.layers ?? []) {
        const exposed = Math.max(0, start + l.liters - Math.max(base, start))
        if (exposed)
          parts.push({
            part: { ...l, available: exposed },
            share: exposed / (liquidAt(s, from) + depositAt(s, from) - base),
          })
        start += l.liters
      }
    }
    for (const { part, share } of parts) {
      // On a uniform filled riser the surface parcel can move directly,
      // preserving the pressure-displacement scheme of the original pools.
      const top = src.source !== from && src.source >= 0 ? sampleLiquid(s, src.source, 0, true) : undefined
      const useTop =
        top &&
        !s.grains.has(from) &&
        !s.grains.has(src.source) &&
        top.group === part.group &&
        !different(top, part) &&
        Math.abs(top.temp - part.temp) < 1e-6
      const sample = useTop ? top : part
      const donor = src.source === -1 || useTop ? src.source : from
      const scale = insert ? 1 : Math.max(1, Math.ceil(src.depth))
      const speed =
        (permeability(panel, sample.viscosity, sample.density) * mobility(sample.viscosity)) /
        (insert ? Math.sqrt(sample.density) : sample.density)
      const amount = Math.min(
        sample.available,
        (cap * transfer(velocity * speed, wet, dt) * open * share) / scale,
      )

      if (!(amount > EPS)) continue
      requests.push({
        dir: velocity > 0 ? d : opposite[d],
        // A point valve has a calibrated flow but no known width. Report
        // only L/s there. Co-moving phases share the same wet section.
        wetSection: panel
          ? panel.span
            ? insert
              ? open * share
              : Math.min(open, wet * roomOpening(w, id, other, d))
            : undefined
          : Math.min(1 - bed, wet) * roomOpening(w, id, other, d),
        impulse:
          lake || insert
            ? undefined
            : { key, factor: (orientation * Math.sign(velocity) * scale) / (dt * cap * speed) },
        from: donor,
        to: dst.id,
        amount,
        maxAbs: dst.pressure + Math.max(0, Math.sign(velocity) * diff),
        counter: !lake,
        sample,
        panel,
        sign: panel?.cell === from ? 1 : -1,
      })
    }
  }
  const ids = detailedCells(s, true, rest?.still).sort((a, b) => a - b)
  for (const id of ids) for (const d of DIRECTIONS) link(id, d)
  for (const id of s.changed)
    if (heightOf(id) === -1 && !solid(w, id) && !s.liquids.has(id)) {
      for (const d of DIRECTIONS) if (lakeCell(w, adjacent(s, id, d))) link(id, d)
    }
  distribute(g, requests, dt)
  for (const id of ids) {
    for (const d of [1, 2] as const) {
      const other = adjacent(s, id, d)
      const left = s.liquids.get(id),
        right = s.liquids.get(other)
      if (!left || !right || coalesced(s, id, other)) continue
      const p = panelAt(s, id, d)
      const open = aperture(p) * roomOpening(w, id, other, d) * clearFace(w, id, d, other, p)
      if (!open) continue
      const h = p
        ? (p.span ? (slot(p).lo + slot(p).hi) / 2 : p.height) * cellVolume(w, id)
        : Math.max(depositAt(s, id), depositAt(s, other))
      const a = sampleLiquid(s, id, h),
        b = sampleLiquid(s, other, h)
      if (!a || !b) continue
      const mixing =
        open * permeability(p, Math.max(a.viscosity, b.viscosity), Math.max(a.density, b.density))
      if (a.group === b.group) {
        if (different(a, b))
          swap(g, id, other, a, b, Math.min(0.5, dt * 0.6) * mixing * Math.min(a.liters, b.liters))
      } else if (!p) {
        // A broad face can exchange a dense bottom stream and a light
        // return stream even if neither full cell has free space.
        const heavy = a.density > b.density ? id : other
        const light = heavy === id ? other : id
        const lo = sampleLiquid(s, heavy, h),
          hi = sampleLiquid(s, light, 0, true)
        if (!lo || !hi || lo.density <= hi.density) continue
        const diff = lo.liters - (s.liquids.get(light)?.layers.find((l) => l.group === lo.group)?.liters ?? 0)
        swap(g, heavy, light, lo, hi, Math.min(diff / 2, dt * open * cellVolume(w, id)))
      }
    }
  }
  // A quiet pressure field can still have a composition gradient. These
  // independent basins have only bare faces and one layer per cell. Keep
  // the same east/south order and re-read after every equal-volume swap.
  if (rest)
    for (const { id, edges } of rest.mixing) {
      for (const { neighbor } of edges) {
        const other = neighbor.id
        const a = s.liquids.get(id)!.layers[0]!,
          b = s.liquids.get(other)!.layers[0]!
        if (different(a, b))
          swap(
            g,
            id,
            other,
            { ...a, available: a.liters },
            { ...b, available: b.liters },
            Math.min(0.5, dt * 0.6) * Math.min(a.liters, b.liters),
          )
      }
    }
}

// Connected mouth width across the map edge at the supply elevation.
// Cuts, filled banks and closed gates reduce the effective section.
function mouthWidth(w: WorldState, id: number) {
  const s = w.space
  const { y } = siteOf(id)
  const sides = y === 0 || y === ROWS - 1 ? ([1, 3] as const) : ([0, 2] as const)
  let width = 1
  for (const d of sides) {
    let at = id,
      pass = 1
    for (;;) {
      const next = adjacent(s, at, d)
      if (next < 0 || solid(w, next)) break
      const p = panelAt(s, at, d)
      pass = Math.min(pass, aperture(p) * clearFace(w, at, d, next, p) * roomOpening(w, at, next, d))
      if (!pass) break
      width += pass
      at = next
    }
  }
  return width
}

// A boundary is a finite-rate opening, never an attribute of a liquid
// cell. Its sill is an absolute elevation and the head includes gas
// pressure. Measure only accepted volume, not the prospective flux.
function exchangeBoundaries(game: GameState, dt: number) {
  const w = game.world,
    s = w.space,
    h = s.hydrology
  if (!h) return
  for (const b of h.boundaries) {
    const id = adjacent(s, b.xy, DOWN)
    if (id < 0 || solid(w, id)) continue
    const head = surface(game, id)
    const cap = cellVolume(w, id)
    const out = b.kind === 'outflow'
    const { density, viscosity } = hydraulic(b.fractions)
    const depth = (head.head - P_ATM_BAR) / (density * GRAVITY_BAR)
    const gap = (out ? 1 : -1) * (depth - 1 - b.level)
    if (gap <= 1e-8) continue
    // Finite upstream reservoir. Broad-crested discharge scales with
    // effective mouth width and head^(3/2); no inflow under back pressure.
    const rate =
      b.kind === 'headwater'
        ? b.limit * Math.min(1, (mouthWidth(w, id) / 5) * mobility(viscosity) * gap ** 1.5)
        : out
          ? b.limit * Math.min(1, gap)
          : b.limit
    const volume = Math.min(rate * dt, cap * gap)
    const donor = out ? sampleLiquid(s, head.source, 0, true) : undefined
    if (out && !donor) continue
    const fluids = donor?.fluids ?? b.fractions
    const total = donor?.liters ?? 1
    const temp = donor?.temp ?? b.temp
    // A boundary exposed to unmodified outdoor air may displace it
    // directly. Account for that gas too, without wake-up pressure pulses.
    const open = openColumn(w, head.id) && !w.media.has(head.source)
    let n: number
    if (open) {
      if (donor) {
        n = takeLiquid(game, head.source, donor, volume)
        w.media.delete(head.source)
      } else {
        n = Math.min(volume, gasVolume(w, head.id))
        if (n > 0) addLiquid(s, head.id, fluids, temp, n / total)
        const up = adjacent(s, head.id, UP)
        if (n < volume && up >= 0 && openColumn(w, up) && !solid(w, up)) {
          const extra = Math.min(volume - n, gasVolume(w, up))
          addLiquid(s, up, fluids, temp, extra / total)
          n += extra
        }
      }
      const a = w.atmosphere.map.base
      const amount = (n * a.amountSL) / a.volumeL
      addAmounts(out ? w.atmosphere.imported : w.atmosphere.exported, a.fractions, amount)
      s.ledger.atmosphericHeat += (out ? 1 : -1) * fluidEnthalpy(a.fractions, a.tempC) * amount
    } else if (donor) n = takeLiquid(game, head.source, donor, volume)
    else {
      // A wall makes the column use the finite-air solver. If the gate
      // passes even a trickle, a single-cell admission would only replace
      // that film each tick and pin the reservoir at the rim forever.
      const lift = density * GRAVITY_BAR
      const pressure = head.pressure + lift * gap
      const plan =
        volume > gasVolume(w, head.id) ? planInlet(game, head, pressure + head.column, lift) : undefined
      const request = Math.min(volume, plan?.room ?? volume)
      n = receiveLiquid(game, head.id, fluids, total, request, temp, pressure)
      const upper = plan?.upper
      if (
        upper &&
        request - n > EPS &&
        gasVolume(w, head.id) <= EPS &&
        aboveColumn(w, head.id) === upper.column.id
      )
        n += receiveLiquid(
          game,
          upper.column.id,
          fluids,
          total,
          request - n,
          temp,
          upper.pressure - upper.column.column,
        )
    }
    bookBoundary(s, b, fluids, total, temp, n)
  }
}
export function stepLiquids(game: GameState, dt: number) {
  const s = game.world.space
  if (dt > 0 && s.grains.size) backwash(game, dt)
  if (dt > 0) exchangeBoundaries(game, dt)
  const resting = dt > 0 && !s.grains.size && !s.hydrology && hydraulicsAtRest(game.world, dt)
  s.flows.clear()
  s.currents.clear()
  if (!(dt > 0)) return
  // Free liquid moves at the simulation rate. The slower air pass must not
  // overwrite a wet aperture's reading or change L/s into SL/s.
  for (const p of surfaces(s).vents) {
    const other = adjacent(s, p.cell, p.dir)
    const wet =
      submerged(game.world, p.cell, p.fitting === 'riser' && p.dir === DOWN ? 0 : p.dir, slot(p).lo) ||
      (other >= 0 &&
        (lakeCell(game.world, other) ||
          submerged(
            game.world,
            other,
            p.fitting === 'riser' && p.dir === UP ? 0 : opposite[p.dir],
            slot(p).lo,
          )))
    if (!p.opening) p.gasRate = 0
    if (wet || p.medium === 'liquid' || !p.opening) {
      p.rate = 0
      p.medium = wet ? 'liquid' : 'gas'
      portMeter(p)
      p.message = !p.opening ? '已关闭' : wet ? '液位平衡' : '等待换气'
    }
  }
  for (const p of surfaces(s).drops) {
    p.rate = 0
    p.medium = 'liquid'
    portMeter(p)
    p.message = p.opening ? '未到堰高' : '已关闭'
  }
  if (resting || (!s.liquids.size && !s.changed.size && !s.grains.size)) return
  const steps = Math.ceil(dt * 30)
  const totals = steps > 1 ? new Map<number, LiquidCurrent>() : undefined
  for (let i = 0; i < steps; i++) {
    const previous = s.momentum ?? new Map<number, number>()
    const work = stepChannels(game.world, dt / steps, previous)
    if (!work || work.active.length || work.fringe.length) {
      const rest = restingFloors(game.world, dt / steps, previous)
      fall(game, dt / steps, previous, rest?.floor)
      relaxSurface(game, dt / steps, rest?.gas)
      levelLiquids(game, dt / steps, previous, restingLiquids(game.world, dt / steps, previous, rest))
    }
    if (s.grains.size || s.deposits.size) stepParticles(game, dt / steps)
    if (totals) accumulate(s, totals, steps)
  }
  if (totals) finish(s, totals)
}
