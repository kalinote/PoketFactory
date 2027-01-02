import { createGame } from '@/core/state'
import { makeEmptyGrid } from '@/world/grid'
import { setupStarterFactory } from '@/world/starter'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import type { AirMap } from '@/core/types/air'

// Recorded test rigs use fixed coordinates on layout 1 (including the
// solar array at 33,10). Keep the playable metric scale and watershed.
// Remove the starter machines for measurements, never override capacity.
export function metricSite(map?: AirMap, seed = 'F-2026') {
  const g = createGame({ random: () => 0.5 })
  setupStarterFactory(g, seed, map, true, 1)
  g.world.grid = makeEmptyGrid()
  g.runtime.creativeMode = true
  recomputePowerGrid(g)
  return g
}

// Isolate the specimen from out-of-frame rivers, wind and ore. Keep the
// production scale and physical kernels. This rig is not a saved terrain.
export function drySite() {
  const g = metricSite()
  const w = g.world
  w.obstacles = {}
  w.ores = {}
  w.hubTiles.clear()
  w.space.liquids.clear()
  const h = w.space.hydrology!
  h.boundaries = []
  h.channel.clear()
  h.beds.clear()
  h.initial = {}
  h.initialHeat = 0
  return g
}
