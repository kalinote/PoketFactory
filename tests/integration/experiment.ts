import { createGame } from '@/core/state'
import type { GameState } from '@/core/types/game'
import { getObstacle, isHub, makeEmptyGrid } from '@/world/grid'
import { setupStarterFactory } from '@/world/starter'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { COLS, ROWS } from '@/data/balance'

export function experiment(width = 6, height = 4) {
  const g = createGame({ random: () => 0.5 })
  setupStarterFactory(g, 'F-2026')
  g.world.grid = makeEmptyGrid()
  recomputePowerGrid(g)
  for (let y = 2; y < ROWS - height; y++)
    for (let x = 2; x < COLS - width; x++) {
      let clear = true
      for (let dy = 0; dy < height; dy++)
        for (let dx = 0; dx < width; dx++) {
          if (isHub(g, x + dx, y + dy) || getObstacle(g, x + dx, y + dy)) clear = false
        }
      if (clear) return { g, x, y }
    }
  throw new Error('地图没有足够的可建造空地')
}

export async function checkpoint(g: GameState) {
  const pf = createGame({ random: () => 0.5 })
  await decodeAndApplySaveString(pf, await encodeSaveString(g))
  const json = restoreJson(JSON.stringify(serializeGame(g)))
  recomputePowerGrid(json)
  recomputePowerGrid(pf)
  return [json, pf] as const
}
