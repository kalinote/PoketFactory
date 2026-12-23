import { occupiedLevels, atLevel } from '@/world/space/levels'
import type { GameState } from '@/core/types/game'
import { recomputePowerGrid } from '@/simulation/electricity/power'

/** Only fully decoded, standalone states reach this point. Browser handles,
 * event subscribers, the random source and the current pause setting stay live. */
export function applyCandidate(game: GameState, candidate: GameState) {
  for (const w of occupiedLevels(candidate.world)) recomputePowerGrid(atLevel(candidate, w.level))
  const runtime = { ...candidate.runtime, paused: game.runtime.paused }
  Object.assign(game, {
    world: candidate.world,
    economy: candidate.economy,
    progress: candidate.progress,
    runtime,
  })
  game.emit({ type: 'terrain' })
  game.emit({ type: 'reset-view' })
}
