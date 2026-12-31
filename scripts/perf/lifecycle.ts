import { createGame } from '@/core/state'
import { atLevel } from '@/world/space/levels'
import { placeAt } from '@/world/placement'
import { demolishBox } from '@/world/selection'
import { setupStarterFactory } from '@/world/starter'
import { stepSimulation } from '@/simulation/step'
import { encodeSaveString } from '@/persistence/codec/encode'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { applyCandidate } from '@/persistence/apply'
import { metricSite } from '../metric-sites'
import { build, at } from '../z-labs'
import { addLiquid } from '@/simulation/space/matter'

// Refresh the *same* root, as the application does. Includes both codecs,
// allocation of temporary floors and an actual change of map and watershed.
export async function churn() {
  const g = metricSite()
  g.runtime.creativeMode = true
  build(g, [{ action: 'dig', cell: at(1, 0, -1) }])
  addLiquid(g.world.space, at(1, 0, -1), { water: 750 }, 26)
  const saved = await encodeSaveString(g)
  const game = createGame({ random: () => 0.5 })
  await decodeAndApplySaveString(game, saved)
  return async (iteration: number) => {
    const old = new WeakRef(game.world.space)
    if (!placeAt(game, 12, 14, 'pipe', 1)) throw Error('could not build')
    for (const z of [1, 0, -1, 0]) {
      game.world = atLevel(game, z).world
      stepSimulation(game, 1 / 30)
    }
    if (!demolishBox(game, { x1: 12, y1: 14, x2: 12, y2: 14 })) throw Error('could not demolish')
    const json = JSON.stringify(serializeGame(game))
    applyCandidate(game, restoreJson(json))
    setupStarterFactory(game, 'F-' + iteration, undefined, true)
    for (let n = 0; n < 6; n++) stepSimulation(game, 1 / 30)
    await decodeAndApplySaveString(game, saved)
    if (game.world.space.liquids.get(at(1, 0, -1))?.liters !== 750 || game.world.grid[14]![12])
      throw Error('stale stock')
    return old
  }
}
