import type { GameState, Parcel } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { DIRECTIONS, isDirection } from '@/core/directions'
import { COLS, ROWS, DX, DY } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { boundary } from './boundaries'
import { inBounds } from '@/world/grid'
import { addEnvHeat, getEnvTemp, getTileThermalCap, getEnvWindSpeed } from './temperature'

// Two open reservoirs per water tile (air above the water, water below).
// Only deviations from the renewable background need storage.
export const WATER_LAYER = COLS * ROWS
const STEP = 0.2

export function isAqueous(key: string) {
  return FLUIDS[key]?.aqueous === true
}
export function sampleMedium(game: GameState, x: number, y: number, water = false) {
  const id = y * COLS + x + (water ? WATER_LAYER : 0)
  const parcel = game.world.media.get(id) ?? boundary(water).background
  const temp = Math.max(-40, Math.min(1200, getEnvTemp(game, x, y) + parcel.excess))
  return { id, temp, fractions: parcel.fractions }
}
export function scaleMixture(map: Amounts, scale: number) {
  const out: Amounts = {}
  for (const [k, v] of Object.entries(map)) if (v > 0) out[k] = v * scale
  return out
}

function blend(
  game: GameState,
  x: number,
  y: number,
  water: boolean,
  input: Amounts,
  volume: number,
  temp: number,
) {
  if (!inBounds(x, y) || volume <= 0 || !Number.isFinite(temp)) return
  const prev = sampleMedium(game, x, y, water)
  const weight = 1 - Math.exp(-volume / boundary(water).volume)
  const next = scaleMixture(prev.fractions, 1 - weight)
  for (const [key, value] of Object.entries(input)) next[key] = (next[key] ?? 0) + value * weight
  const delta = (temp - prev.temp) * weight
  if (water) addEnvHeat(game, x, y, delta * getTileThermalCap(game, x, y))
  const excess = water ? 0 : prev.temp + delta - getEnvTemp(game, x, y)
  storeParcel(game.world.media, prev.id, next, excess)
}

export function emitGas(game: GameState, x: number, y: number, map: Amounts, volume: number, temp: number) {
  const gas: Amounts = {}
  let total = 0
  for (const [key, v] of Object.entries(map)) {
    if (FLUIDS[key]?.kind === 'gas' && v > 0) {
      gas[key] = v
      total += v
    }
  }
  if (total > 0 && volume > 0 && Number.isFinite(temp) && boundary(false).connected(game, x, y)) {
    blend(game, x, y, false, scaleMixture(gas, 1 / total), volume, temp)
    game.world.boundaryFlow.exhaustSL += volume
  }
}

// The ground term already exchanges heat with the tile. Only the plume
// anomaly modifies the separate fresh-air convection term. Debit that
// contribution from the air, leaving the background throughflow renewable.
export function plumeHeatTransfer(game: GameState, x: number, y: number, capacity: number, alpha: number) {
  const id = y * COLS + x
  const air = game.world.media.get(id)
  if (!air?.excess) return 0
  const airCapacity = boundary(false).volume * 0.28
  const delta = air.excess * Math.min(alpha, airCapacity / (airCapacity + capacity))
  storeParcel(game.world.media, id, { ...air.fractions }, air.excess - (delta * capacity) / airCapacity)
  return delta
}

// A trap on the bank discharges into the water tile it faces. Return the
// accepted volume so upstream storage is debited only for real transfers.
export function returnWater(
  game: GameState,
  x: number,
  y: number,
  map: Amounts,
  volume: number,
  temp: number,
) {
  if (!boundary(true).connected(game, x, y) || !Number.isFinite(temp)) return 0
  let total = 0
  for (const [key, v] of Object.entries(map)) {
    if (v <= 0) continue
    if (!isAqueous(key)) return 0
    total += v
  }
  if (total <= 0 || volume <= 0) return 0
  const moved = Math.min(total, volume)
  blend(game, x, y, true, scaleMixture(map, 1 / total), moved, temp)
  game.world.boundaryFlow.returnL += moved
  return moved
}

// Draw only after downstream acceptance. Replacement water is supplied by
// the rest of the lake. Unused air from selective intake leaves the map.
export function replenish(game: GameState, x: number, y: number, volume: number, water = false) {
  const source = boundary(water)
  if (volume <= 0 || !source.connected(game, x, y)) return
  if (water) game.world.boundaryFlow.waterL += volume
  else game.world.boundaryFlow.airSL += volume
  if (!water && !game.world.media.has(y * COLS + x)) return
  blend(game, x, y, water, source.background.fractions, volume, source.refillC ?? getEnvTemp(game, x, y))
}

function storeParcel(field: Map<number, Parcel>, id: number, mix: Amounts, excess: number) {
  const water = id >= WATER_LAYER
  const base = boundary(water).background
  let total = 0
  for (const k in mix) {
    const v = mix[k] ?? 0
    if (v < 1e-6) delete mix[k]
    else total += v
  }
  let diff = 0
  for (const k in mix) {
    const v = (mix[k] ?? 0) / total
    mix[k] = v
    diff += Math.abs(v - (base.fractions[k] ?? 0))
  }
  if (diff < 0.00005 && Math.abs(excess) < 0.02) field.delete(id)
  else field.set(id, { fractions: mix, excess: Math.max(-1240, Math.min(1240, excess)) })
}

// Move deviations, not whole background parcels. The same four-neighbour
// stencil works for both layers; water never crosses a shore. Wind moves a
// fraction downstream and an open boundary can carry it off the map.
function mixStep(game: GameState) {
  const next = new Map<number, Parcel>()
  function send(id: number, p: Parcel, base: Parcel, weight: number) {
    let dst = next.get(id)
    if (!dst) {
      dst = { fractions: { ...base.fractions }, excess: 0 }
      next.set(id, dst)
    }
    const f = dst.fractions
    for (const k in base.fractions) f[k] = (f[k] ?? 0) - weight * (base.fractions[k] ?? 0)
    for (const k in p.fractions) f[k] = (f[k] ?? 0) + weight * (p.fractions[k] ?? 0)
    dst.excess += weight * p.excess
  }
  for (const [id, p] of game.world.media) {
    const water = id >= WATER_LAYER
    const x = id % COLS,
      y = Math.floor((id % WATER_LAYER) / COLS)
    const base = boundary(water).background
    const dir = game.world.envWindDir[y]?.[x]
    const layer = boundary(water)
    const wind = layer.wind ? getEnvWindSpeed(game, x, y) : 0
    const drift = isDirection(dir) ? Math.min(0.44, wind * 0.14) : 0
    const diffuse = layer.diffusion
    const retention = Math.exp(-STEP * layer.renewal)
    let keep = 1 - drift
    for (const d of DIRECTIONS) {
      const nx = x + DX[d],
        ny = y + DY[d]
      if (!layer.connected(game, nx, ny)) continue
      keep -= diffuse
      send(id + DX[d] + DY[d] * COLS, p, base, (diffuse + (dir === d ? drift : 0)) * retention)
    }
    send(id, p, base, keep * retention)
  }
  for (const [id, p] of next) storeParcel(next, id, p.fractions, p.excess)
  game.world.media = next
}

export function stepMedia(game: GameState, dt: number) {
  if (!game.world.media.size || dt <= 0) return
  game.world.mixingTime += dt
  while (game.world.mixingTime + 1e-9 >= STEP && game.world.media.size) {
    game.world.mixingTime = Math.max(0, game.world.mixingTime - STEP)
    mixStep(game)
  }
  if (!game.world.media.size) game.world.mixingTime = 0
}
