import type { WorldState } from '@/core/types/game'
import type { Panel } from '@/core/types/space'
import { adjacent, solid, buildingAt, DOWN, UP, panelAt, depositAt, gasVolume } from './geometry'
import { roomOpening } from './links'

// A side downcomer is one closed bend. Its leg must fit through the
// adjacent shaft. It cannot pierce a floor, a machine, or a sealed room.
export function landing(w: WorldState, p: Panel) {
  const s = w.space
  if (p.dir === UP) return -1
  const shaft = p.dir === DOWN ? p.cell : adjacent(s, p.cell, p.dir)
  if (shaft < 0 || solid(w, shaft)) return -1
  if (
    shaft !== p.cell &&
    (buildingAt(w, shaft) ||
      panelAt(s, shaft, DOWN) ||
      gasVolume(w, shaft) <= 0 ||
      depositAt(s, shaft) > 0 ||
      !roomOpening(w, p.cell, shaft, p.dir))
  )
    return -1
  const end = adjacent(s, shaft, DOWN)
  if (end < 0 || solid(w, end) || !roomOpening(w, shaft, end, DOWN)) return -1
  return end
}
