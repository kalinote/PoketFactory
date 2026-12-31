import type { WorldState } from '@/core/types/game'
import type { Space, Panel, LiquidLayer } from '@/core/types/space'
import { DIRECTIONS } from '@/core/directions'
import {
  adjacent,
  cellVolume,
  faceKey,
  FACES,
  DOWN,
  UP,
  siteOf,
  panelAt,
  solid,
} from '@/world/space/geometry'
import { section, surfaces } from '@/world/space/sections'
import { GRAVITY_BAR } from '../fluid/liquids'
import { gasPressure } from '../thermal/physics'
import { drive, type Momentum } from './momentum'

// Disjoint planar basins. Only permanent walls end a component. Unmodelled
// openings, inlets and adjustable partitions keep the full stencil active.
// A basin can span any number of sections. The original order of all
// remaining cell and face operations is independent of the partition size.
interface Site {
  id: number
  above: number
  upKey: number
  edges: { neighbor: Site; key: number }[]
  pressure: number
  head: number
  layer?: LiquidLayer
}
interface Basin {
  cells: Site[]
  walls: Panel[]
  lid: boolean
  mixes: boolean
}
function partition(s: Space) {
  const bases = new Set<number>()
  const groups = new Map<number, Basin[]>()
  for (const p of surfaces(s).faces) {
    if (p.dir < UP || p.fitting !== 'wall') continue
    const id = p.dir === DOWN ? p.cell : adjacent(s, p.cell, UP)
    if (id >= 0) bases.add(id)
  }
  for (const start of bases) {
    const sites = new Map<number, Site>()
    const walls: Panel[] = []
    let closed = true,
      lid = true
    function insert(id: number) {
      const site: Site = {
        id,
        above: adjacent(s, id, UP),
        upKey: faceKey(s, id, UP),
        edges: [],
        pressure: 0,
        head: 0,
      }
      sites.set(id, site)
      bases.delete(id)
      return site
    }
    insert(start)
    for (const a of sites.values()) {
      walls.push(panelAt(s, a.id, DOWN)!)
      for (const dir of DIRECTIONS) {
        const p = panelAt(s, a.id, dir)
        if (p) {
          if (p.fitting !== 'wall') closed = false
          else walls.push(p)
          continue
        }
        const other = adjacent(s, a.id, dir)
        const neighbor = sites.get(other) ?? (bases.has(other) ? insert(other) : undefined)
        if (!neighbor) closed = false
        else if (a.id < other) a.edges.push({ neighbor, key: faceKey(s, a.id, dir) })
      }
    }
    if (!closed) continue
    // Pressure relaxation can also visit one dry layer above the liquid.
    // A plain lid directly on top, or an independently sealed roof, is safe.
    for (const { id, above } of sites.values()) {
      const ceiling = panelAt(s, id, UP)
      if (ceiling) {
        if (ceiling.fitting !== 'wall') lid = false
        else walls.push(ceiling)
        continue
      }
      if (above < 0) {
        lid = false
        break
      }
      const roof = panelAt(s, above, UP)
      if (roof?.fitting !== 'wall') {
        lid = false
        break
      }
      walls.push(roof)
      for (const d of DIRECTIONS) {
        const p = panelAt(s, above, d)
        if (p?.fitting === 'wall') {
          walls.push(p)
          continue
        }
        const neighbor = adjacent(s, id, d)
        if (p || !sites.has(neighbor) || panelAt(s, neighbor, UP)) lid = false
      }
    }
    const { x, y, z } = siteOf(start)
    const key = section(x, y, z)
    let owners = groups.get(key)
    if (!owners) groups.set(key, (owners = []))
    owners.push({ cells: [...sites.values()].sort((a, b) => a.id - b.id), walls, lid, mixes: false })
  }
  return {
    groups,
    panels: s.panels,
    size: s.panels.size,
    revision: s.revision,
    min: s.minZ,
    max: s.maxZ,
    floor: new Set<number>(),
    still: new Set<number>(),
    mixing: [] as Site[],
    gas: new Set<number>(),
  }
}

const cache = new WeakMap<Space, ReturnType<typeof partition>>()
function regions(s: Space) {
  let r = cache.get(s)
  if (
    !r ||
    r.panels !== s.panels ||
    r.size !== s.panels.size ||
    r.revision !== s.revision ||
    r.min !== s.minZ ||
    r.max !== s.maxZ
  ) {
    r = partition(s)
    cache.set(s, r)
  }
  return r
}

// Use exactly the pressure and mixture tests of the full pass. No additional
// epsilon and no extrapolation of a previous quiet step. This also runs after
// a port/pump changes a parcel in the *current* step.
export function differs(a: LiquidLayer, b: LiquidLayer) {
  for (const k in a.fluids)
    if (Math.abs(a.fluids[k]! / a.liters - (b.fluids[k] ?? 0) / b.liters) > 1e-9) return true
  return Object.keys(a.fluids).length !== Object.keys(b.fluids).length
}
function atEquilibrium(w: WorldState, room: Basin, dt: number, previous: Momentum, airOnly: boolean) {
  const s = w.space,
    base = w.atmosphere.map.base
  let lo = Infinity,
    hi = -Infinity
  for (const a of room.cells) {
    const id = a.id,
      cell = s.liquids.get(id)
    if (cell?.layers.length !== 1 || s.deposits.has(id) || s.grains.has(id) || solid(w, id)) return false
    const layer = cell.layers[0]!,
      cap = cellVolume(w, id)
    if (!(cell.liters > 1e-8 && cell.liters < cap * (1 - 1e-7))) return false
    const gap = cap - cell.liters,
      local = w.media.get(id)
    const p = gasPressure(
      local?.amountSL ?? gap * (base.amountSL / base.volumeL),
      gap,
      local?.tempC ?? base.tempC,
    )
    if (airOnly) {
      lo = Math.min(lo, p)
      hi = Math.max(hi, p)
      if (!panelAt(s, id, UP)) {
        const next = a.above
        if (s.liquids.has(next) || s.deposits.has(next) || s.grains.has(next) || solid(w, next)) return false
        const gas = w.media.get(next),
          volume = cellVolume(w, next)
        const above = gasPressure(
          gas?.amountSL ?? volume * (base.amountSL / base.volumeL),
          volume,
          gas?.tempC ?? base.tempC,
        )
        lo = Math.min(lo, above)
        hi = Math.max(hi, above)
      }
      if (hi - lo >= 1e-5) return false
    } else {
      if (s.momentum?.has(a.upKey)) return false
      a.pressure = p
      a.head = p + (layer.liters / cap) * layer.density * GRAVITY_BAR
      a.layer = layer
    }
  }
  if (airOnly) return true
  room.mixes = false
  for (const a of room.cells) {
    for (const { neighbor: b, key } of a.edges) {
      let diff = a.head - b.head
      const dp = a.pressure - b.pressure
      // Bare horizontal face, unsealed gas on each side, same atmosphere.
      if (Math.abs(dp) > 1e-9) diff -= dp
      if (Math.abs(drive(previous.get(key) ?? 0, diff / GRAVITY_BAR, dt)) >= 1e-8) return false
      if (a.layer!.group !== b.layer!.group) return false
      if (!room.mixes && differs(a.layer!, b.layer!)) room.mixes = true
    }
  }
  return true
}

export function restingFloors(w: WorldState, dt: number, previous: Momentum) {
  const s = w.space
  if (!s.enabled || !s.hydrology || !s.panels.size || w.atmosphere.spaces.size) return
  const r = regions(s)
  r.floor.clear()
  r.gas.clear()
  for (const rooms of r.groups.values())
    for (const room of rooms) {
      if (!room.walls.every((p) => p.fitting === 'wall')) continue
      for (const a of room.cells) r.floor.add(a.id)
      if (room.lid && atEquilibrium(w, room, dt, previous, true)) for (const a of room.cells) r.gas.add(a.id)
    }
  return r
}
export function restingLiquids(
  w: WorldState,
  dt: number,
  previous: Momentum,
  r: ReturnType<typeof restingFloors>,
) {
  if (!r) return
  r.still.clear()
  r.mixing.length = 0
  for (const rooms of r.groups.values())
    for (const room of rooms) {
      if (r.floor.has(room.cells[0]!.id) && atEquilibrium(w, room, dt, previous, false)) {
        for (const a of room.cells) {
          r.still.add(a.id)
          if (room.mixes && a.edges.length) r.mixing.push(a)
        }
      }
      for (const a of room.cells) a.layer = undefined
    }
  return r
}

// The set determines which orientation owns each pressure face, and
// iteration order affects the next face. Both are part of the cache key.
function gasPlan(s: Space, cells: Set<number>) {
  const order = [...cells]
  const edges: { id: number; other: number; dir: import('@/core/types/space').Face }[] = []
  for (const id of order) {
    for (const dir of FACES) {
      const other = adjacent(s, id, dir)
      if (other < 0 || (other < id && cells.has(other)) || panelAt(s, id, dir)) continue
      edges.push({ id, other, dir })
    }
  }
  return {
    order,
    edges,
    panels: s.panels,
    revision: s.revision,
    min: s.minZ,
    max: s.maxZ,
    size: s.panels.size,
  }
}
const relaxation = new WeakMap<Space, ReturnType<typeof gasPlan>>()
export function pressureFaces(s: Space, cells: Set<number>) {
  const prev = relaxation.get(s)
  if (
    prev &&
    prev.revision === s.revision &&
    prev.panels === s.panels &&
    prev.size === s.panels.size &&
    prev.min === s.minZ &&
    prev.max === s.maxZ &&
    cells.size === prev.order.length
  ) {
    let i = 0
    for (const id of cells)
      if (prev.order[i++] !== id) {
        i = -1
        break
      }
    if (i === cells.size) return prev.edges
  }
  const next = gasPlan(s, cells)
  relaxation.set(s, next)
  return next.edges
}
