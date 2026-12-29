import type { GameState, WorldState } from '@/core/types/game'
import type { Face } from '@/core/types/space'
import {
  adjacent,
  cellVolume,
  depositAt,
  DOWN,
  liquidAt,
  panelAt,
  solid,
  solidVolume,
  UP,
} from '@/world/space/geometry'
import { roomOpening, submerged } from '@/world/space/links'
import { P_ATM_BAR } from '@/data/balance'
import { GRAVITY_BAR } from '../fluid/liquids'
import { readAir } from '../environment/air'
const EPS = 1e-8

// Integrate only the column above the aperture, including all overlying layers.
export function hydro(w: WorldState, id: number, height: number) {
  const cap = cellVolume(w, id)
  let lower = depositAt(w.space, id) / cap,
    head = 0
  const cell = w.space.liquids.get(id)
  if (cell)
    for (const l of cell.layers) {
      const upper = lower + l.liters / cap
      head += Math.max(0, upper - Math.max(height, lower)) * l.density * GRAVITY_BAR
      lower = upper
    }
  return head
}
// Only the next open cell of the same riser can receive the surface.
export function aboveColumn(w: WorldState, id: number) {
  const s = w.space,
    next = adjacent(s, id, UP)
  return next < 0 ||
    solid(w, next) ||
    s.deposits.has(next) ||
    panelAt(s, id, UP) ||
    !roomOpening(w, id, next, UP)
    ? -1
    : next
}
export function surface(game: GameState, base: number, height = 0) {
  const w = game.world,
    s = w.space
  let id = base,
    depth = 0,
    column = 0,
    source = base
  for (;;) {
    const cap = cellVolume(w, id)
    const n = liquidAt(s, id)
    if (n > EPS) source = id
    column += hydro(w, id, id === base ? height : 0)
    const occupied = n + solidVolume(s, id)
    depth += occupied / cap
    // The lateral solve may just have taken a thin film from a full
    // column. A gap below 0.1 mL under contiguous liquid is still wet for
    // the head calculation. Its actual gas and liquid remain on the books.
    if (!n || occupied < cap * (1 - 1e-7)) break
    const next = aboveColumn(w, id)
    if (next < 0 || (occupied < cap - EPS && !liquidAt(s, next))) break
    id = next
  }
  const air = readAir(game, id)
  const pressure = air.volumeL > EPS ? air.pressure : P_ATM_BAR
  return { source, id, pressure, depth, column, head: pressure + column }
}

/** Pressure at the actual aperture. An exposed port sees gas. A wet port
 * sees the connected headspace plus only the fluid lying above the hole. */
export function facePressure(g: GameState, id: number, dir: Face, height: number) {
  if (!submerged(g.world, id, dir, height)) return readAir(g, id).pressure
  const level = dir === UP ? 1 : dir === DOWN ? 0 : height
  return surface(g, id, level).head
}
