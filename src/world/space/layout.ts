import type { Building } from '@/core/types/building'
import type { GameState, WorldState } from '@/core/types/game'
import { atLevel } from './levels'
import { ground, siteOf } from './geometry'
import { cutJoints } from './lines'

/** Copy only affected planes. No simulation stock, air, clock or money is
 * rewound by validating a change to the structural graph. */
export function layout(game: GameState, changes: ReadonlyMap<number, Building | null>) {
  const root = ground(game.world)
  const s = root.space
  const space = { ...s, levels: new Map(s.levels), joints: new Map(s.joints), posts: new Map(s.posts) }
  const world: WorldState = { ...root, space, grid: root.grid.map((row) => row.slice()) }
  const draft = { ...game, world }
  const views = new Map([[0, world]])
  for (const [id, b] of changes) {
    const { x, y, z } = siteOf(id)
    let view = views.get(z)
    if (!view) {
      const orig = atLevel(draft, z).world
      view = { ...orig, grid: orig.grid.map((row) => row.slice()), space, surface: world }
      space.levels.set(z, view)
      views.set(z, view)
    }
    view.grid[y]![x] = b
    if (!b) cutJoints(space, id)
  }
  return draft
}
