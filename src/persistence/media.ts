import type { GameState, Parcel } from '@/core/types/game'
import { COLS } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { WATER_LAYER, isAqueous } from '@/simulation/environment/media'
import { getObstacle } from '@/world/grid'

// JSON and compressed saves use the same sparse layer ids and checks.
export function restoreParcel(game: GameState, id: number, parcel: Parcel) {
  const water = id >= WATER_LAYER
  if (
    id < 0 ||
    id >= 2 * WATER_LAYER ||
    game.world.media.has(id) ||
    Math.abs(parcel.excess) > 1240 ||
    (water &&
      (parcel.excess !== 0 ||
        getObstacle(game, id % COLS, Math.floor((id - WATER_LAYER) / COLS)) !== 'water'))
  )
    throw new Error('环境区域无效')
  const f = parcel.fractions
  let sum = 0
  for (const [key, v] of Object.entries(f)) {
    if (v < 0 || !Number.isFinite(v) || (water ? !isAqueous(key) : FLUIDS[key]?.kind !== 'gas'))
      throw new Error('环境组分无效')
    sum += v
  }
  if (Math.abs(sum - 1) > 0.00002) throw new Error('环境组分比例无效')
  for (const key in f) f[key] = (f[key] ?? 0) / sum
  game.world.media.set(id, parcel)
}
