import type { GameState, Parcel } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { DIRECTIONS } from '@/core/directions'
import { COLS, DX, DY } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { lake } from './boundaries'
import { inBounds } from '@/world/grid'
import { addEnvHeat, getEnvTemp, getTileThermalCap } from './temperature'

import { WATER_LAYER, UPPER_AIR, MIX_STEP } from '@/data/atmosphere'
import { sampleAir, scaleMixture, withdrawAir } from './air'
import { mixAir } from './transport'
export { WATER_LAYER } from '@/data/atmosphere'
export { emitGas, scaleMixture } from './air'

export function isAqueous(key: string) {
  return FLUIDS[key]?.aqueous === true
}
export function sampleMedium(game: GameState, x: number, y: number, water = false) {
  if (!water) return sampleAir(game, x, y)
  const id = y * COLS + x + WATER_LAYER
  const parcel = game.world.media.get(id) ?? lake.background
  return { id, temp: getEnvTemp(game, x, y), fractions: parcel.fractions }
}

function blendWater(game: GameState, x: number, y: number, input: Amounts, volume: number, temp: number) {
  if (!inBounds(x, y) || volume <= 0 || !Number.isFinite(temp)) return
  const prev = sampleMedium(game, x, y, true)
  const weight = 1 - Math.exp(-volume / lake.volume)
  const next = scaleMixture(prev.fractions, 1 - weight)
  for (const [key, value] of Object.entries(input)) next[key] = (next[key] ?? 0) + value * weight
  addEnvHeat(game, x, y, (temp - prev.temp) * weight * getTileThermalCap(game, x, y))
  storeParcel(game.world.media, prev.id, next, 0)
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
  if (!lake.connected(game, x, y) || !Number.isFinite(temp)) return 0
  let total = 0
  for (const [key, v] of Object.entries(map)) {
    if (v <= 0) continue
    if (!isAqueous(key)) return 0
    total += v
  }
  if (total <= 0 || volume <= 0) return 0
  const moved = Math.min(total, volume)
  blendWater(game, x, y, scaleMixture(map, 1 / total), moved, temp)
  game.world.boundaryFlow.returnL += moved
  return moved
}

// Draw only after downstream acceptance. Replacement water is supplied by
// the rest of the lake.
export function replenish(game: GameState, x: number, y: number, volume: number, water = false) {
  if (volume <= 0 || !inBounds(x, y)) return
  if (!water) {
    withdrawAir(game, sampleAir(game, x, y), volume)
    return
  }
  if (!lake.connected(game, x, y)) return
  game.world.boundaryFlow.waterL += volume
  blendWater(game, x, y, lake.background.fractions, volume, lake.refillC ?? getEnvTemp(game, x, y))
}

function storeParcel(field: Map<number, Parcel>, id: number, mix: Amounts, excess: number) {
  const base = lake.background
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

// The water layer remains a renewable liquid reservoir, independent of the
// column of gas above it. There is no airborne transport through this step.
function mixWater(game: GameState) {
  const next = new Map<number, Parcel>()
  const layer = lake
  const retention = Math.exp(-MIX_STEP * layer.renewal)
  function send(id: number, p: Parcel, weight: number) {
    let dst = next.get(id)
    if (!dst) {
      dst = { fractions: { ...layer.background.fractions }, excess: 0 }
      next.set(id, dst)
    }
    const f = dst.fractions
    for (const k in layer.background.fractions)
      f[k] = (f[k] ?? 0) - weight * (layer.background.fractions[k] ?? 0)
    for (const k in p.fractions) f[k] = (f[k] ?? 0) + weight * (p.fractions[k] ?? 0)
  }
  for (const [id, p] of game.world.media) {
    if (id < WATER_LAYER || id >= UPPER_AIR) continue
    game.world.media.delete(id)
    const x = id % COLS,
      y = Math.floor((id - WATER_LAYER) / COLS)
    let keep = 1
    for (const d of DIRECTIONS) {
      if (!layer.connected(game, x + DX[d], y + DY[d])) continue
      keep -= layer.diffusion
      send(id + DX[d] + DY[d] * COLS, p, layer.diffusion * retention)
    }
    send(id, p, keep * retention)
  }
  for (const [id, p] of next) storeParcel(game.world.media, id, p.fractions, 0)
}

export function stepMedia(game: GameState, dt: number) {
  if (!(dt > 0 && Number.isFinite(dt))) return
  const w = game.world
  w.mixingTime += dt
  while (w.mixingTime + 1e-9 >= MIX_STEP) {
    w.mixingTime = Math.max(0, w.mixingTime - MIX_STEP)
    w.atmosphere.clock += MIX_STEP
    mixWater(game)
    mixAir(game)
  }
}
