import { RoutePlan } from '@/world/plan'
import { siteOf } from '@/world/space/geometry'
import { at, build, lab } from './z-helpers'
import type { DragTool } from '@/world/drag'
import type { RouteMode } from '@/world/routing/profile'

export function pit(width: number, depth = 2, rise = 0) {
  const g = lab()
  g.world.ores = {}
  g.world.obstacles = {}
  g.world.hubTiles.clear()
  build(
    g,
    Array.from({ length: width }, (_, x) =>
      Array.from({ length: depth }, (_, z) => ({ action: 'dig' as const, cell: at(x + 1, 0, -1 - z) })),
    ).flat(),
  )
  if (rise)
    build(
      g,
      Array.from({ length: rise }, (_, z) => ({ action: 'fill' as const, cell: at(width + 1, 0, z) })),
    )
  return g
}
export function route(
  g: ReturnType<typeof lab>,
  length: number,
  tool: DragTool = 'pipe',
  mode: RouteMode = 'auto',
  reverse = false,
) {
  const plan = new RoutePlan(g, tool, mode),
    a = siteOf(at()),
    b = siteOf(at(length))
  plan.add(reverse ? b : a, reverse ? a : b)
  return plan
}
