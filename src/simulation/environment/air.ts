import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { AirEvent, AirLayer, AirSpace } from '@/core/types/air'
import { cellId, cellVolume, gasVolume, heightOf } from '@/world/space/geometry'
import { AREA, createAtmosphere } from '@/data/atmosphere'
import { COLS, ROWS, P_ATM_BAR } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { getBuildingAt, inBounds } from '@/world/grid'
import { gasPressure, mixtureCapacity } from '../thermal/physics'

// Existing pairwise diffusion threshold. A tighter sufficient bound
// below only avoids repeating the same test on up to six faces.
export const FRACTION_DIFFERENCE = 2e-6

export interface AirSample {
  // Private proof for a simultaneous diffusion pass, with its own
  // immutable reference composition. Never persisted on a parcel.
  nearBase?: boolean
  // Empty unless every strictly positive component is in this batch's
  // reference order. These are full JS numbers, never quantized fractions.
  ordered?: number[]
  id: number
  space: AirSpace
  fractions: Amounts
  amountSL: number
  volumeL: number
  temp: number
  capacity: number
  density: number // g/L
  pressure: number // absolute bar
}

export function column(game: GameState, id: number) {
  const a = game.world.atmosphere
  if (
    (game.world.space.enabled || game.world.level !== 0) &&
    (heightOf(id) < 0 || heightOf(id) >= a.map.layers)
  )
    return a.map.base
  return a.spaces.get(id % AREA) ?? a.map.base
}

export function airId(game: GameState, x: number, y: number, layer: AirLayer = 0) {
  const w = game.world
  return cellId(x, y, w.level + (layer && w.level === 0 && w.atmosphere.map.layers === 2 ? 1 : 0))
}

export function portLayer(game: GameState, x: number, y: number): AirLayer {
  return game.world.level === 0 &&
    getBuildingAt(game, x, y)?.highPort &&
    game.world.atmosphere.map.layers === 2
    ? 1
    : 0
}

export function scaleMixture(map: Amounts, scale: number) {
  const out: Amounts = {}
  for (const k in map) {
    const v = map[k] ?? 0
    if (v > 0 && scale > 0) out[k] = v * scale
  }
  return out
}

function properties(
  fractions: Amounts,
  out: Pick<AirSample, 'capacity' | 'density' | 'nearBase' | 'ordered'>,
  base?: { fractions: Amounts; keys: string[]; values: number[] },
) {
  let mass = 0,
    capacity = 0,
    count = 0,
    close = !!base,
    ordered = !!base
  const packed = out.ordered
  for (const key in fractions) {
    // At most 9e-7 per component on both sides proves a separation
    // strictly below the unchanged pairwise diffusion threshold (2e-6).
    // Do not approximate the composition, density or pressure itself.
    if (ordered && base && packed) {
      const fraction = fractions[key]!
      if (fraction > 0 && base.keys[count] === key) {
        packed[count] = fraction
        if (!(Math.abs(fraction - base.values[count]!) <= 0.45 * FRACTION_DIFFERENCE)) close = false
        count++
      } else ordered = false
    }
    const f = FLUIDS[key]
    if (!f) continue
    const density = fractions[key]! * f.density
    mass += density
    capacity += density * 1000 * f.cp
  }
  if (packed) {
    const aligned = ordered && count === base?.keys.length
    out.nearBase = aligned && close
    packed.length = aligned ? count : 0
  }
  out.density = mass
  out.capacity = capacity
}
export function airProperties(fractions: Amounts) {
  const keys = Object.keys(fractions)
  const props = { fractions, density: 0, capacity: 0, keys, values: keys.map((k) => fractions[k]!) }
  properties(fractions, props)
  return props
}

export function readAir(
  game: GameState,
  id: number,
  background = false,
  base?: ReturnType<typeof airProperties>,
  volume?: number,
  // Only pass private scratch storage whose previous sample is no longer in use.
  reuse?: AirSample,
): AirSample {
  const space = column(game, id)
  const p = background ? undefined : game.world.media.get(id)
  const layers = game.world.atmosphere.map.layers
  const w = game.world
  const spatial = w.space.enabled || w.level !== 0
  const volumeL = !spatial
    ? space.volumeL / layers
    : background
      ? cellVolume(w, id)
      : (volume ?? gasVolume(w, id))
  const amountSL =
    p?.amountSL ?? (spatial ? volumeL * (space.amountSL / space.volumeL) : space.amountSL / layers)
  const temp = p?.tempC ?? space.tempC
  const fractions = amountSL > 0 ? (p?.fractions ?? space.fractions) : {}
  const pressure = gasPressure(amountSL, volumeL, temp)
  const out: AirSample = reuse ?? {
    id,
    space,
    fractions,
    amountSL,
    volumeL,
    temp,
    capacity: 0,
    density: 0,
    pressure,
  }
  if (reuse) {
    out.id = id
    out.space = space
    out.fractions = fractions
    out.amountSL = amountSL
    out.volumeL = volumeL
    out.temp = temp
    out.pressure = pressure
  }
  if (base && !out.ordered) out.ordered = []
  if (base && base.fractions === fractions) {
    const packed = out.ordered!
    packed.length = 0
    for (let i = 0; i < base.keys.length; i++) {
      const n = base.values[i]!
      if (!(n > 0)) {
        packed.length = 0
        break
      }
      packed[i] = n
    }
    out.nearBase = true
    out.capacity = base.capacity
    out.density = base.density
  } else properties(fractions, out, base)
  out.capacity = amountSL * (0.15 * out.capacity)
  out.density = volumeL ? (out.density * 1000 * amountSL) / volumeL : 0
  return out
}

export function sampleAir(game: GameState, x: number, y: number, layer: AirLayer = 0) {
  return readAir(game, airId(game, x, y, layer))
}

export function partialPressure(air: AirSample, key: string) {
  return air.pressure * (air.fractions[key] ?? 0)
}

export function airStock(air: AirSample) {
  return scaleMixture(air.fractions, air.amountSL)
}

// A zero inventory is an explicit saved state. Never alias a background map
// when changing a cell. Only the open-air solver may return a cell to baseline.
export function storeAir(game: GameState, id: number, amountSL: number, fractions: Amounts, tempC: number) {
  const temp = amountSL > 0 ? Math.min(4000, Math.max(-273, tempC)) : column(game, id).tempC
  game.world.media.set(id, {
    amountSL: Math.max(0, amountSL),
    fractions: amountSL > 0 ? fractions : {},
    tempC: temp,
  })
}

export function setAirStock(game: GameState, id: number, stock: Amounts, temp: number) {
  let amount = 0
  for (const key in stock) amount += Math.max(0, stock[key] ?? 0)
  storeAir(game, id, amount, scaleMixture(stock, amount > 0 ? 1 / amount : 0), temp)
}

// Consumes a private, newly assembled inventory. Use setAirStock for a
// shared snapshot. Keep both multiplications (SL and reciprocal total):
// a temperature change must normalise exactly as a transfer would.
export function commitAirStock(game: GameState, id: number, stock: Amounts, temp: number) {
  let amount = 0
  for (const key in stock) amount += Math.max(0, stock[key] ?? 0)
  const inv = amount > 0 ? 1 / amount : 0
  for (const key in stock) {
    const n = stock[key]!
    if (n > 0 && inv > 0) stock[key] = n * inv
    else delete stock[key]
  }
  // If this is the private parcel installed earlier by this contact,
  // preserve its allocation and the original normalisation arithmetic.
  const parcel = game.world.media.get(id)
  if (amount > 0 && parcel?.fractions === stock) {
    parcel.amountSL = amount
    parcel.tempC = Math.min(4000, Math.max(-273, temp))
  } else storeAir(game, id, amount, stock, temp)
}

export function airEvent(game: GameState, id: number, action: AirEvent['action'], amount: number) {
  const a = game.world.atmosphere
  a.events.set(id, { action, amount, at: a.clock, sourceLevel: game.world.level })
}

// A device only debits a confirmed delivery. Selective withdrawal is limited to
// a reaction or the historic oxygen concentrator, never a normal mixture port.
export function withdrawAir(
  game: GameState,
  air: AirSample,
  requested: number,
  key?: string,
  action: AirEvent['action'] = '取气',
) {
  const volume = Math.max(0, Math.min(requested, air.amountSL * (key ? (air.fractions[key] ?? 0) : 1)))
  if (!(volume > 0)) return 0
  if (key) {
    const stock = airStock(air)
    stock[key] = Math.max(0, (stock[key] ?? 0) - volume)
    setAirStock(game, air.id, stock, air.temp)
  } else storeAir(game, air.id, air.amountSL - volume, air.fractions, air.temp)
  game.world.boundaryFlow.airSL += volume
  airEvent(game, air.id, action, volume)
  return volume
}

// Upper bound on injected standard litres. Hot gas also needs room to expand.
// A high back pressure must stop a sender before it discards its own inventory.
export function exhaustRoom(air: AirSample, temp: number, capacityPerSL: number, maxBar = 2.5) {
  if (air.volumeL <= 0 || air.pressure >= maxBar || !(capacityPerSL > 0)) return 0
  // Solve (n+x)·T_mix = constant using heat-capacity-weighted temperature.
  // Merely adding the incoming partial pressure overfills a hot heavy plume.
  const target = (maxBar / P_ATM_BAR) * air.volumeL * 298.15
  const inlet = Math.max(0.15, temp + 273.15)
  if (!air.amountSL) return target / inlet
  const local = air.temp + 273.15
  const a = inlet * capacityPerSL
  const b = air.capacity * local + capacityPerSL * (air.amountSL * inlet - target)
  const c = Math.max(0, target - air.amountSL * local) * air.capacity
  const root = Math.sqrt(b * b + 4 * a * c)
  return b > 0 ? (2 * c) / (root + b) : (root - b) / (2 * a)
}

export function emitGas(
  game: GameState,
  x: number,
  y: number,
  map: Amounts,
  volume: number,
  temp: number,
  preview = false,
  layer: AirLayer = portLayer(game, x, y),
  maxBar = 2.5,
) {
  if (!(volume > 0) || !Number.isFinite(volume) || !Number.isFinite(temp)) return 0
  const gas: Amounts = {}
  let total = 0
  for (const k in map) {
    const n = map[k] ?? 0
    if (!Number.isFinite(n) || n < 0) return 0
    if (n > 0 && FLUIDS[k]?.kind === 'gas') {
      gas[k] = n
      total += n
    }
  }
  if (!(total > 0) || !Number.isFinite(total)) return 0
  if (!inBounds(x, y)) {
    const edge = sampleAir(
      game,
      Math.max(0, Math.min(COLS - 1, x)),
      Math.max(0, Math.min(ROWS - 1, y)),
      layer,
    )
    if (edge.space.room || !edge.space.opening || !edge.space.permeability) return 0
    if (!preview) {
      const a = game.world.atmosphere
      for (const k in gas) a.exported[k] = (a.exported[k] ?? 0) + ((gas[k] ?? 0) * volume) / total
      game.world.boundaryFlow.exhaustSL += volume
    }
    return volume
  }
  const air = sampleAir(game, x, y, layer)
  const delivered = Math.min(volume, exhaustRoom(air, temp, mixtureCapacity(gas) / total, maxBar))
  if (preview) return delivered
  if (delivered > 0) {
    const added = scaleMixture(gas, delivered / total)
    const cap = mixtureCapacity(added)
    const mix = airStock(air)
    for (const k in added) mix[k] = (mix[k] ?? 0) + (added[k] ?? 0)
    setAirStock(game, air.id, mix, (air.temp * air.capacity + temp * cap) / (air.capacity + cap))
    game.world.boundaryFlow.exhaustSL += delivered
  }
  airEvent(game, air.id, delivered + 1e-8 < volume ? '排气受阻' : '排气', delivered)
  return delivered
}

// Transfer sensible heat once between the gas and the exchanger wall.
// The ground contact has a separate capacity and is handled by the caller.
export function exchangeWithAir(
  game: GameState,
  x: number,
  y: number,
  wall: number,
  capacity: number,
  alpha: number,
) {
  const air = sampleAir(game, x, y)
  if (air.capacity <= 0 || capacity <= 0) return 0
  const delta = (air.temp - wall) * Math.min(alpha, air.capacity / (air.capacity + capacity))
  if (Math.abs(delta) <= 1e-4) return 0
  storeAir(game, air.id, air.amountSL, air.fractions, air.temp - (delta * capacity) / air.capacity)
  return delta
}

export function setRoomOpening(game: GameState, room: number, opening: number) {
  const a = game.world.atmosphere
  if (!room || !Number.isFinite(opening)) return
  const next = Math.max(0, Math.min(1, opening))
  const base = a.map.base.room === room ? { ...a.map.base, opening: next } : a.map.base
  const map = {
    ...a.map,
    base,
    regions: a.map.regions.map((r) => (r.room === room ? { ...r, opening: next } : r)),
  }
  const { spaces, interfaces } = createAtmosphere(map)
  Object.assign(a, { map, spaces, interfaces })
}
