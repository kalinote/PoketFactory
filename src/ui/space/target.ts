import type { WorldState } from '@/core/types/game'
import { game } from '@/app/session'
import type { BuildingId } from '@/data/buildings'
import { atLevel } from '@/world/space/levels'
import { deviceOpacity, footingLevel, terrainColumn } from '@/world/space/surface'
import { cellId, heightOf } from '@/world/space/geometry'
import { lineFamily, postAt } from '@/world/space/lines'
import { switchLevel, workshop } from './state'

// A projection never populates the base grid. Empty planes are only retained
// by setBuildingAt when an actual placement succeeds.
const emptyLayers = new WeakMap<WorldState, Map<number, WorldState>>()
export function placementView(x: number, y: number, type: BuildingId, preview = false) {
  const { world: w } = game
  if (!workshop.follow || type === 'pump' || w.grid[y]?.[x]) return game
  const head = lineFamily(type) ? postAt(w.space, cellId(x, y, 0)) : undefined
  const z = head !== undefined ? heightOf(head) : footingLevel(w, x, y)
  if (!preview || !z || w.space.levels.has(z)) return atLevel(game, z)
  // A stationary ghost can be rendered hundreds of times over an unbuilt
  // plane. Keep one empty grid per height, never use it for a placement.
  let layers = emptyLayers.get(w)
  if (!layers) emptyLayers.set(w, (layers = new Map()))
  let world = layers.get(z)
  if (!world) layers.set(z, (world = atLevel(game, z).world))
  return { ...game, world }
}

export function visibleMachine(x: number, y: number) {
  if (!workshop.follow) return game.world.grid[y]?.[x] ? game : undefined
  const c = terrainColumn(game.world, x, y, true, workshop.reveal)
  if (!deviceOpacity(game.world, c)) return undefined
  return atLevel(game, heightOf(c.device))
}

// The existing inspector, its controls and power graphs all use the real
// machinery plane. Return to the surface on close unless manually sliced.
export function inspectLevel(z: number) {
  if (workshop.follow && z !== game.world.level) {
    switchLevel(z)
    workshop.returnToSurface = true
  }
}
export function leaveInspection() {
  if (workshop.returnToSurface) switchLevel(0, true)
}
