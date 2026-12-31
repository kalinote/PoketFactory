import type { GameState } from '@/core/types/game'
import { initializeWatershed } from '@/world/watershed'
import { atLevel } from '@/world/space/levels'
import { validCell } from '@/world/space/geometry'

// The starter river has beds down to -6. Truncating that river at -1
// changes the hydraulic solve. Start both sparse-height controls from the
// same one-storey shoreline, then expand only the empty range.
export function sparseControl(g: GameState, count: 3 | 17) {
  const s = g.world.space
  s.minZ = -1
  s.maxZ = 1
  s.liquids.clear()
  s.hydrology = undefined
  initializeWatershed(g, 'legacy')
  if (count === 17) {
    s.minZ = -8
    s.maxZ = 8
  }
  for (const id of s.liquids.keys()) if (!validCell(s, id)) throw Error('out-of-range river')
  for (let z = s.minZ; z <= s.maxZ; z++) atLevel(g, z)
  if (s.levels.size) throw Error('observation allocated a level')
}
