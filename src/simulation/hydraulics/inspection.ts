import type { GameState } from '@/core/types/game'
import type { Panel } from '@/core/types/space'
import { faceAreaM2 } from '@/data/scale'
import { P_ATM_BAR } from '@/data/balance'
import {
  adjacent,
  buildingAt,
  cellVolume,
  depositAt,
  DOWN,
  heightOf,
  liquidAt,
  opposite,
  panelAt,
  solid,
  UP,
} from '@/world/space/geometry'
import { openBand, aperture, slot, submerged, clearFace, roomOpening } from '@/world/space/links'
import { basin } from '@/world/space/survey'
import { facePressure, surface } from '../space/liquid'
import { isContainer } from '@/buildings/guards'
import { liquidHead } from '../fluid/liquids'
import { landing } from '@/world/space/drop'
import { socketHeight } from './socket'

// Both the inspector and control probes measure the inside of the
// physical opening. A through-pipe contains its own fluid, independent
// of the air or pond around it.
export function innerPressure(g: GameState, p: Panel) {
  if (p.fitting === 'spill' || (p.fitting === 'riser' && p.dir === DOWN))
    return surface(g, p.cell, p.height).head
  const h = socketHeight(p)
  if (p.fitting === 'pipe') {
    const inner = buildingAt(g.world, p.cell)
    if (isContainer(inner)) return Math.max(0, P_ATM_BAR + inner.pressure - h * liquidHead(inner.fluids))
  }
  return facePressure(g, p.cell, p.dir, h)
}

export function portView(g: GameState, p: Panel) {
  const w = g.world,
    s = w.space,
    other = p.fitting === 'spill' ? landing(w, p) : adjacent(s, p.cell, p.dir)
  const h = socketHeight(p)
  const z = heightOf(p.cell) + h
  const { lo, hi } = slot(p)
  const point = p.dir < UP && !p.span
  const level = (id: number) =>
    id < 0 || solid(w, id) ? 0 : (liquidAt(s, id) + depositAt(s, id)) / cellVolume(w, id)
  const lip = p.dir >= UP ? h : lo
  const wet =
    p.fitting === 'spill' || (p.fitting === 'riser' && p.dir === DOWN)
      ? level(p.cell) > p.height
      : submerged(w, p.cell, p.dir, lip)
  const farWet =
    other >= 0 &&
    (p.fitting === 'riser' && p.dir === UP
      ? level(other) > p.height
      : submerged(w, other, opposite[p.dir], lip))
  const outer = buildingAt(w, other)
  const socket =
    p.fitting === 'tap' || p.fitting === 'inlet' || p.fitting === 'outlet' || p.fitting === 'pipe'
  const inside = innerPressure(g, p)
  const outside =
    socket && isContainer(outer)
      ? Math.max(0, P_ATM_BAR + outer.pressure - (z - heightOf(other)) * liquidHead(outer.fluids))
      : other >= 0 && !solid(w, other)
        ? p.fitting === 'spill'
          ? surface(g, other).head
          : p.fitting === 'riser' && p.dir === UP
            ? surface(g, other, p.height).head
            : facePressure(g, other, opposite[p.dir], h)
        : undefined
  const free =
    (socket ? (p.dir < UP && p.span ? hi - lo : 1) : aperture(p)) * clearFace(w, p.cell, p.dir, other, p)
  const area = faceAreaM2(p.dir)
  const wetPart =
    point || p.dir >= UP
      ? wet || farWet
        ? free
        : 0
      : socket
        ? Math.min(free, Math.max(0, Math.min(hi, Math.max(level(p.cell), level(other))) - (hi - free)))
        : openBand(
            p,
            Math.max(
              depositAt(s, p.cell) / cellVolume(w, p.cell),
              depositAt(s, other) / cellVolume(w, other),
            ),
            Math.max(level(p.cell), level(other)),
          )
  return {
    other,
    z,
    lip: heightOf(p.cell) + lip,
    wet,
    farWet,
    inside,
    outside,
    area: point || p.fitting === 'spill' ? undefined : free * area * (socket ? p.opening : 1),
    wetArea: point || p.fitting === 'spill' ? undefined : wetPart * area * (socket ? p.opening : 1),
    liquid: p.medium === 'liquid' ? (p.rate ?? 0) : 0,
    gas: (p.bubbleRate ?? 0) + (p.gasRate ?? (p.medium === 'gas' ? (p.rate ?? 0) : 0)),
  }
}

export function freeLevel(g: GameState, id: number) {
  const w = g.world,
    s = w.space
  if (solid(w, id)) return
  while (id >= 0) {
    const below = adjacent(s, id, DOWN)
    if (
      solid(w, below) ||
      !aperture(s.panels.size ? panelAt(s, id, DOWN) : undefined) ||
      !roomOpening(w, id, below, DOWN) ||
      s.deposits.has(id)
    )
      break
    id = below
  }
  const h = surface(g, id)
  return { base: id, level: heightOf(id) + h.depth, wet: liquidAt(s, id) > 0 }
}

// Streaming levels are never cached. Only reuse an unchanged terrain search.
const paths = new WeakMap<
  GameState['world']['space'],
  {
    rev: number
    gate?: number
    base: number
    path: ReturnType<typeof basin>
  }
>()
export function spillView(g: GameState, id: number, column = freeLevel(g, id)) {
  if (!column) return
  const s = g.world.space
  let hit = paths.get(s)
  if (
    !hit ||
    s.deposits.size ||
    hit.rev !== s.revision ||
    hit.gate !== s.gateRevision ||
    column.base !== hit.base
  ) {
    hit = { rev: s.revision, gate: s.gateRevision, base: column.base, path: basin(g.world, column.base) }
    if (s.deposits.size) paths.delete(s)
    else paths.set(s, hit)
  }
  const { path } = hit
  if (!path?.sill) return
  const downstream = path.sill.to >= 0 ? freeLevel(g, path.sill.to) : undefined
  return { ...path, ...column, downstream, gap: path.height - column.level }
}
