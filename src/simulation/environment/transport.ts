import { mixSpatialAir } from '../space/atmosphere'
import { FACES, adjacent } from '@/world/space/geometry'
import { gasLink, obstruction } from '@/world/space/links'
import type { GameState } from '@/core/types/game'
import type { AirFlow } from '@/core/types/air'
import type { Amounts } from '@/core/types/material'
import { DIRECTIONS } from '@/core/directions'
import { airPassage, AREA, MIX_STEP, UPPER_AIR } from '@/data/atmosphere'
import { AMBIENT_TEMP, COLS, DX, DY, ROWS } from '@/data/balance'
import { getBuildingAt, getObstacle, inBounds } from '@/world/grid'
import { contactHeat, mixtureCapacity } from '../thermal/physics'
import { column, readAir, scaleMixture, storeAir, type AirSample } from './air'
import { airActivation, reactAir } from './reactions'
import { addEnvHeat, getEnvTemp, getTileThermalCap } from './temperature'

interface Frame {
  air: AirSample
  flow: AirFlow
  received: Amounts
  heat: number
  passage: number
  wind: number
  wx: number
  wy: number
}

function passage(game: GameState, id: number) {
  const c = column(game, id)
  if (id >= UPPER_AIR) return c.permeability
  const x = id % COLS,
    y = Math.floor(id / COLS)
  const b = getBuildingAt(game, x, y)
  if (b) return c.permeability * (airPassage[b.type] ?? 1)
  const obstacle = getObstacle(game, x, y)
  const obstruction = obstacle === 'rock' || obstacle === 'earth' ? 0.35 : 1
  return c.permeability * obstruction
}

export function linkOpenness(game: GameState, left: number, right: number) {
  if (game.world.space.enabled) {
    const d = FACES.find((d) => adjacent(game.world.space, left, d) === right)
    if (d === undefined) return 0
    return (
      gasLink(game.world, left, d, right) *
      Math.min(obstruction(game.world, left), obstruction(game.world, right))
    )
  }
  if (column(game, left).room !== column(game, right).room) return 0
  return Math.min(passage(game, left), passage(game, right))
}

function frame(game: GameState, id: number): Frame {
  const air = readAir(game, id)
  const natural = air.space.room === 0 ? game.world.atmosphere.map.wind : undefined
  const jet = game.world.atmosphere.jets.get(id)
  const x = (natural ? DX[natural.dir] * natural.speed : 0) + (jet ? DX[jet.dir] * jet.speed : 0)
  const y = (natural ? DY[natural.dir] * natural.speed : 0) + (jet ? DY[jet.dir] * jet.speed : 0)
  const speed = Math.abs(x) + Math.abs(y)
  const scale = speed ? Math.min(0.14, 0.24 / speed) : 0
  return {
    air,
    flow: { dx: 0, dy: 0, rise: 0, incoming: 0, outgoing: 0, outsideIn: 0, outsideOut: 0 },
    received: {},
    heat: 0,
    passage: passage(game, id),
    wind: speed * scale,
    wx: x * scale,
    wy: y * scale,
  }
}

function credit(target: Frame, gas: AirSample, amount: number) {
  if (!(amount > 0 && gas.amountSL > 0)) return
  for (const k in gas.fractions)
    target.received[k] = (target.received[k] ?? 0) + (gas.fractions[k] ?? 0) * amount
  target.heat += ((gas.capacity * amount) / gas.amountSL) * gas.temp
  target.flow.incoming += amount
}

function send(source: Frame, target: Frame, amount: number) {
  if (!(amount > 0)) return
  source.flow.outgoing += amount
  credit(target, source.air, amount)
}

// Record the largest net flow through a face. Balanced diffusion moves
// components both ways, but must not invent a prevailing direction.
function recordFace(flow: AirFlow, dir: number, out: number) {
  if (out > (flow.strongestOut ?? 1e-7)) {
    flow.strongestOut = out
    flow.toward = dir
  } else if (-out > (flow.strongestIn ?? 1e-7)) {
    flow.strongestIn = -out
    flow.from = dir
  }
}

// Each edge is solved once from the previous state. Outgoing fractions are
// bounded by 5 * (.05 + .056) + .12 (buoyancy) + .04 (shear) + .24 (wind).
// Even at a pressure discontinuity all destinations together get <= 93%.
function connect(a: Frame, b: Frame, d: number) {
  const l = a.air,
    r = b.air
  if (l.space.room !== r.space.room) return
  const vertical = d === 4
  const pass = vertical ? 1 : Math.min(a.passage, b.passage)
  if (!pass) return
  if (!a.wind && !b.wind && l.fractions === r.fractions && l.temp === r.temp && l.pressure === r.pressure)
    return
  const commonVolume = Math.min(l.volumeL, r.volumeL)
  const diffusion = vertical ? 0.012 : 0.05
  const ratio = (l.pressure - r.pressure) / Math.max(1e-9, l.pressure, r.pressure)
  let ab = l.amountSL * ((diffusion * commonVolume) / l.volumeL + 0.056 * Math.max(0, ratio))
  let ba = r.amountSL * ((diffusion * commonVolume) / r.volumeL + 0.056 * Math.max(0, -ratio))
  if (vertical) {
    // A light lower layer rises, displacing the same number of SL down.
    // A stable density gradient still mixes slowly by diffusion.
    const instability = Math.max(0, (r.density - l.density) / Math.max(1e-9, r.density))
    const shear = Math.min(0.04, 0.2 * Math.hypot(a.wx - b.wx, a.wy - b.wy))
    const swap = Math.min(l.amountSL, r.amountSL) * (0.12 * Math.sqrt(instability) + shear)
    ab += swap
    ba += swap
    a.flow.rise += ab
    b.flow.rise -= ba
  } else {
    const dx = DX[d] ?? 0,
      dy = DY[d] ?? 0
    ab += l.amountSL * Math.max(0, a.wx * dx + a.wy * dy)
    ba += r.amountSL * Math.max(0, -b.wx * dx - b.wy * dy)
    const net = (ab - ba) * pass
    recordFace(a.flow, d, net)
    recordFace(b.flow, (d + 2) % 4, -net)
    a.flow.dx += net * (DX[d] ?? 0)
    a.flow.dy += net * (DY[d] ?? 0)
    b.flow.dx += net * (DX[d] ?? 0)
    b.flow.dy += net * (DY[d] ?? 0)
  }
  send(a, b, ab * pass)
  send(b, a, ba * pass)
}

function account(totals: Amounts, fractions: Amounts, amount: number) {
  for (const k in fractions) totals[k] = (totals[k] ?? 0) + (fractions[k] ?? 0) * amount
}

// Horizontal wind crossing the map edge exchanges real stock with the
// outside. A sealed room cannot draw replacement gas through this path.
function edge(game: GameState, node: Frame, d: number) {
  const { air, wind, passage, flow } = node
  if (!wind || !air.space.opening || air.space.room) return
  const outward = node.wx * (DX[d] ?? 0) + node.wy * (DY[d] ?? 0)
  const factor = Math.abs(outward) * passage * air.space.opening
  if (outward > 0) {
    const n = air.amountSL * factor
    recordFace(flow, d, n)
    flow.dx += n * (DX[d] ?? 0)
    flow.dy += n * (DY[d] ?? 0)
    flow.outgoing += n
    flow.outsideOut += n
    account(game.world.atmosphere.exported, air.fractions, n)
  } else if (outward < 0) {
    const base = readAir(game, air.id, true)
    const n = base.amountSL * factor
    recordFace(flow, d, -n)
    flow.dx -= n * (DX[d] ?? 0)
    flow.dy -= n * (DY[d] ?? 0)
    credit(node, base, n)
    flow.outsideIn += n
    account(game.world.atmosphere.imported, base.fractions, n)
  }
}

// Shorelines naturally equilibrate between lake and dry terrain. This range
// is the resting surface state, not a heat source running along every coast.
function surfaceExcess(t: number) {
  return t > AMBIENT_TEMP ? t - AMBIENT_TEMP : t < 20 ? t - 20 : 0
}

function ground(game: GameState, id: number, temp: number, capacity: number) {
  const x = id % COLS,
    y = Math.floor(id / COLS)
  const groundT = getEnvTemp(game, x, y)
  // The steady terrain/sky temperature offset is maintained by the map.
  const difference = surfaceExcess(groundT) - (temp - column(game, id).tempC)
  if (Math.abs(difference) < 0.01 || difference * (groundT - temp) <= 0) return temp
  const diff = Math.sign(difference) * Math.min(Math.abs(difference), Math.abs(groundT - temp))
  const q = contactHeat(diff, capacity, 120 * getTileThermalCap(game, x, y), 4, MIX_STEP)
  addEnvHeat(game, x, y, -q / 120)
  return temp + q / capacity
}

function commit(game: GameState, node: Frame) {
  const { air, flow, received } = node
  const { id, space } = air
  const a = game.world.atmosphere
  if (
    !flow.incoming &&
    !flow.outgoing &&
    !game.world.media.has(id) &&
    space.tempC < airActivation - 0.5 &&
    (id >= UPPER_AIR || Math.abs(surfaceExcess(getEnvTemp(game, id % COLS, Math.floor(id / COLS)))) < 0.01)
  )
    return
  const left = Math.max(0, air.amountSL - flow.outgoing)
  const stock = scaleMixture(air.fractions, left)
  for (const k in received) stock[k] = (stock[k] ?? 0) + (received[k] ?? 0)
  let amount = left + flow.incoming
  let heat = (air.amountSL > 0 ? air.capacity * (left / air.amountSL) * air.temp : 0) + node.heat
  // A roof opening exchanges a finite fraction with the local outdoor
  // reservoir. The lower layer has no direct access through the upper one.
  const open = id >= UPPER_AIR || a.map.layers === 1 ? space.opening : 0
  const nominal = space.amountSL / a.map.layers
  if (open) {
    const fraction = -Math.expm1(-1.05 * open * MIX_STEP)
    const incoming = nominal * fraction
    flow.outgoing += amount * fraction
    flow.incoming += incoming
    flow.outsideOut += amount * fraction
    flow.outsideIn += incoming
    account(a.exported, stock, fraction)
    account(a.imported, space.fractions, incoming)
    for (const k in stock) stock[k] = (stock[k] ?? 0) * (1 - fraction)
    for (const k in space.fractions) stock[k] = (stock[k] ?? 0) + (space.fractions[k] ?? 0) * incoming
    heat = heat * (1 - fraction) + space.tempC * mixtureCapacity(space.fractions) * incoming
    amount = amount * (1 - fraction) + incoming
  }
  const capacity = mixtureCapacity(stock)
  let temp = capacity > 0 ? heat / capacity : space.tempC
  if (id < AREA && capacity > 0) temp = ground(game, id, temp, capacity)
  a.flows.set(id, flow)
  // Round off only through a real opening. Account for that last tiny
  // exchange too. Closed spaces retain even trace gases and a true vacuum.
  if (open && Math.abs(amount - nominal) < 0.002 && Math.abs(temp - space.tempC) < 0.002) {
    let settled = true
    for (const k in stock) {
      const base = (space.fractions[k] ?? 0) * nominal
      // Preserve trace constituents absent from the outdoor reservoir.
      if (Math.abs((stock[k] ?? 0) - base) > (base ? 0.002 : 1e-12)) settled = false
    }
    for (const k in space.fractions)
      if (Math.abs((stock[k] ?? 0) - (space.fractions[k] ?? 0) * nominal) > 0.002) settled = false
    if (settled && temp < airActivation) {
      for (const k in stock) {
        const delta = (stock[k] ?? 0) - (space.fractions[k] ?? 0) * nominal
        if (delta > 0) {
          a.exported[k] = (a.exported[k] ?? 0) + delta
          flow.outgoing += delta
          flow.outsideOut += delta
        }
      }
      for (const k in space.fractions) {
        const delta = (space.fractions[k] ?? 0) * nominal - (stock[k] ?? 0)
        if (delta > 0) {
          a.imported[k] = (a.imported[k] ?? 0) + delta
          flow.incoming += delta
          flow.outsideIn += delta
        }
      }
      game.world.media.delete(id)
      return
    }
  }
  storeAir(game, id, amount, scaleMixture(stock, amount > 0 ? 1 / amount : 0), temp)
  if (temp >= airActivation - 0.5) reactAir(game, id, MIX_STEP, flow)
}

export function mixAir(game: GameState) {
  if (game.world.space.enabled) return mixSpatialAir(game)
  const { world } = game
  const a = world.atmosphere
  a.flows.clear()
  for (const [id, event] of a.events) if (a.clock - event.at > 6) a.events.delete(id)
  const active = new Set<number>()
  const layered = a.map.layers === 2
  function include(id: number) {
    const pos = id % AREA
    active.add(pos)
    if (layered) active.add(pos + UPPER_AIR)
  }
  for (const id of world.media.keys()) if (id < AREA || id >= UPPER_AIR) include(id)
  for (const id of a.interfaces) include(id)
  for (const [id, space] of a.spaces) if (space.tempC >= airActivation - 0.5) include(id)
  for (const id of a.jets.keys()) include(id)
  for (let y = 0; y < ROWS; y++) {
    const ground = world.envTempGrid[y]
    for (let x = 0; x < COLS; x++) {
      if (
        a.map.wind?.speed ||
        a.map.base.tempC >= airActivation - 0.5 ||
        (ground && Math.abs(surfaceExcess(ground[x] ?? AMBIENT_TEMP)) >= 0.01)
      )
        include(y * COLS + x)
    }
  }
  if (!active.size) return
  const frames = new Map<number, Frame>()
  function get(id: number) {
    let node = frames.get(id)
    if (!node) {
      node = frame(game, id)
      frames.set(id, node)
    }
    return node
  }
  for (const id of active) {
    const x = id % COLS,
      y = Math.floor((id % AREA) / COLS)
    const node = get(id)
    for (const d of DIRECTIONS) {
      if (!inBounds(x + DX[d], y + DY[d])) {
        edge(game, node, d)
        continue
      }
      const next = id + DX[d] + COLS * DY[d]
      if (next > id || !active.has(next)) connect(node, get(next), d)
    }
    if (layered && id < AREA) connect(node, get(id + UPPER_AIR), 4)
  }
  for (const node of frames.values()) commit(game, node)
  a.jets.clear()
}
