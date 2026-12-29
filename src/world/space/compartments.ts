import type { WorldState } from '@/core/types/game'
import type { Space } from '@/core/types/space'
import { adjacent, FACES, liquidAt } from './geometry'
import { traceRegion } from './links'

type Shell = ReturnType<typeof traceRegion>
const partitions = new WeakMap<Space, Map<number, Shell>>()
// Cache only complete, closed shells. Flow/pressure/heat are always
// measured live, so opening a small hole cannot merge the inventories.
export function compartment(w: WorldState, id: number) {
  const s = w.space
  let cache = partitions.get(s)
  if (!cache) partitions.set(s, (cache = new Map()))
  let shell = cache.get(id)
  if (!shell) {
    shell = traceRegion(w, id, 'shell')
    if (!shell.escape) for (const cell of shell.cells) cache.set(cell, shell)
  }
  return { ...shell, water: shell.cells.reduce((n, cell) => n + liquidAt(s, cell), 0) }
}
export function invalidatePartitions(s: Space, edits: Iterable<number>) {
  const map = partitions.get(s)
  if (!map?.size) return
  function discard(id: number) {
    const old = map!.get(id)
    if (old) for (const cell of old.cells) map!.delete(cell)
  }
  for (const id of edits) {
    discard(id)
    for (const dir of FACES) discard(adjacent(s, id, dir))
  }
}

// Estimate for steady through-flow only. Do not add flows internal
// to a folded compartment, or count both ends of the same hole.
export function residence(w: WorldState, cells: Set<number>) {
  const s = w.space
  let volume = 0,
    rate = 0
  for (const id of cells) {
    volume += liquidAt(s, id)
    const faces = s.currents.get(id)?.faces
    if (faces)
      for (const d of FACES) {
        if (!cells.has(adjacent(s, id, d))) rate += Math.max(0, -(faces[d] ?? 0))
      }
  }
  for (const p of s.panels.values()) {
    if (cells.has(p.cell) && p.medium === 'liquid' && ['tap', 'inlet', 'outlet'].includes(p.fitting))
      rate += Math.max(0, p.rate ?? 0)
  }
  return rate > 1e-7 ? volume / rate : null
}
