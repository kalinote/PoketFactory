import type { Building, Position } from '@/core/types/building'
import type { WorldState } from '@/core/types/game'

// Edits and restores happen between fixed steps. Snapshot positions (never
// device values) once before sampling controls, in original row-major order.
// Standalone callers outside the solver always see current grid contents.
type Entry = Position & { b: Building }
const active = new WeakMap<WorldState, Entry[]>()
function scan(w: WorldState) {
  const entries: Entry[] = []
  for (let y = 0; y < w.grid.length; y++) {
    const row = w.grid[y]!
    for (let x = 0; x < row.length; x++) {
      const b = row[x]
      if (b) entries.push({ x, y, b })
    }
  }
  return entries
}
export function indexMachines(worlds: WorldState[]) {
  for (const w of worlds) active.set(w, scan(w))
}
export function releaseMachines(worlds: WorldState[]) {
  for (const w of worlds) active.delete(w)
}
export function machines(w: WorldState) {
  return active.get(w) ?? scan(w)
}
