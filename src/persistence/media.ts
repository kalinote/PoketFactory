import { validCell } from '@/world/space/geometry'
import type { GameState, Parcel } from '@/core/types/game'
import { COLS } from '@/data/balance'
import { UPPER_AIR, AREA } from '@/data/atmosphere'
import { FLUIDS } from '@/data/fluids'
import { isAqueous } from '@/simulation/environment/media'
import { column, storeAir } from '@/simulation/environment/air'
import { getEnvTemp } from '@/simulation/environment/temperature'
import { getObstacle } from '@/world/grid'

export function restoreParcel(game: GameState, id: number, parcel: Parcel) {
  const water = id >= AREA && id < UPPER_AIR
  const layers = game.world.atmosphere.map.layers
  const x = id % COLS,
    y = Math.floor((id % AREA) / COLS)
  const modern = parcel.amountSL !== undefined
  if (
    !Number.isInteger(id) ||
    id < 0 ||
    (game.world.space.enabled ? !water && !validCell(game.world.space, id) : id >= (layers + 1) * AREA) ||
    game.world.media.has(id) ||
    modern !== (parcel.tempC !== undefined) ||
    (!modern && (parcel.excess === undefined || Math.abs(parcel.excess) > 1240 || id >= UPPER_AIR)) ||
    (water &&
      (game.world.space.hydrology || modern || parcel.excess !== 0 || getObstacle(game, x, y) !== 'water'))
  )
    throw new Error('环境区域无效')
  const f = parcel.fractions
  let sum = 0
  for (const [key, v] of Object.entries(f)) {
    if (v < 0 || !Number.isFinite(v) || (water ? !isAqueous(key) : FLUIDS[key]?.kind !== 'gas'))
      throw new Error('环境组分无效')
    sum += v
  }
  if (parcel.amountSL === 0 ? sum !== 0 : Math.abs(sum - 1) > 0.00002) throw new Error('环境组分比例无效')
  if (sum) for (const key in f) f[key] = (f[key] ?? 0) / sum
  if (water) {
    game.world.media.set(id, { fractions: f, excess: 0 })
    return
  }
  if (game.world.space.scale !== 'legacy' && !modern) throw Error('米制空间缺少气体库存')
  const amount = parcel.amountSL ?? column(game, id).amountSL / layers
  const temp = parcel.tempC ?? Math.max(-40, Math.min(1200, getEnvTemp(game, x, y) + (parcel.excess ?? 0)))
  if (!(amount >= 0 && amount <= 1e12 && temp >= -273 && temp <= 4000)) throw new Error('气体存量或温度无效')
  storeAir(game, id, amount, f, temp)
}
