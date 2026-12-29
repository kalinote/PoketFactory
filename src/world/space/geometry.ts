import type { WorldState } from '@/core/types/game'
import type { Face, Site, Space } from '@/core/types/space'
import { CELL_L, METRIC, litersAtDepth, type WorldScale } from '@/data/scale'
import { AREA } from '@/data/atmosphere'
import { COLS, ROWS } from '@/data/balance'

export const UP = 4
export const DOWN = 5
export const FACES = [0, 1, 2, 3, UP, DOWN] as const
export const opposite = [2, 3, 0, 1, DOWN, UP] as const
export const MAX_HEIGHT = 32

export function createSpace(scale: WorldScale = 'legacy'): Space {
  return {
    scale,
    enabled: false,
    minZ: -8,
    maxZ: 8,
    levels: new Map(),
    changed: new Set(),
    posts: new Map(),
    joints: new Map(),
    panels: new Map(),
    liquids: new Map(),
    deposits: new Map(),
    grains: new Map(),
    materials: {
      in: {},
      solidIn: {},
      absorbed: {},
      released: {},
      out: {},
      vaporized: {},
      condensed: {},
      frozen: {},
      melted: {},
      precipitated: {},
      dissolved: {},
    },
    phaseLimit: new Map(),
    ledger: {
      lakeIn: 0,
      lakeOut: 0,
      pipeIn: 0,
      pipeOut: 0,
      gasIn: 0,
      gasOut: 0,
      steamIn: 0,
      steamOut: 0,
      vaporized: 0,
      condensed: 0,
      heatIn: 0,
      heatOut: 0,
      carriedIn: 0,
      carriedOut: 0,
      pumpHeat: 0,
      atmosphericHeat: 0,
      groundHeat: 0,
      latent: 0,
      excavated: 0,
      filled: 0,
    },
    elapsed: 0,
    revision: 0,
    active: 0,
    flows: new Map(),
    currents: new Map(),
    phaseRates: new Map(),
  }
}

// Stable indices for parcels. Band 1 still belongs to renewable lakes and
// band 2 is the old upper atmosphere. No dependence on the current map depth.
export function cellId(x: number, y: number, z: number) {
  return (z === 0 ? 0 : z > 0 ? z + 1 : 128 + z) * AREA + y * COLS + x
}
export function heightOf(id: number) {
  const band = Math.floor(id / AREA)
  return band === 0 ? 0 : band > MAX_HEIGHT + 1 ? band - 128 : band - 1
}
export function siteOf(id: number): Site {
  return { x: id % COLS, y: Math.floor((id % AREA) / COLS), z: heightOf(id) }
}
export function validCell(s: Space, id: number) {
  if (!Number.isSafeInteger(id) || id < 0 || Math.floor(id / AREA) === 1) return false
  const z = heightOf(id)
  // A forged band 128..160 would otherwise alias an existing nonnegative Z.
  return z >= s.minZ && z <= s.maxZ && id === cellId(0, 0, z) + (id % AREA)
}
export function inside(s: Pick<Space, 'minZ' | 'maxZ'>, { x, y, z }: Site) {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    Number.isInteger(z) &&
    x >= 0 &&
    x < COLS &&
    y >= 0 &&
    y < ROWS &&
    z >= s.minZ &&
    z <= s.maxZ
  )
}
export function adjacent(s: Space, id: number, d: Face) {
  switch (d) {
    case 0:
      return id % AREA < COLS ? -1 : id - COLS
    case 1:
      return id % COLS === COLS - 1 ? -1 : id + 1
    case 2:
      return id % AREA >= AREA - COLS ? -1 : id + COLS
    case 3:
      return id % COLS === 0 ? -1 : id - 1
    case UP:
    case DOWN: {
      const z = heightOf(id) + (d === UP ? 1 : -1)
      return z < s.minZ || z > s.maxZ ? -1 : cellId(0, 0, z) + (id % AREA)
    }
  }
}
// The owner of a shared face lies west, north or below its neighbour.
export function faceKey(s: Space, id: number, d: Face) {
  if (d === 3 || d === 0 || d === DOWN) {
    const other = adjacent(s, id, d)
    if (other !== -1) return other * 6 + opposite[d]
  }
  return id * 6 + d
}
export function panelAt(s: Space, id: number, d: Face) {
  return s.panels.get(faceKey(s, id, d))
}
export function ground(w: WorldState) {
  return w.surface ?? w
}
// Reuse coordinate strings on every thermal, atmospheric and hydraulic
// face. The obstacle lookup itself stays live for edits and old saves.
const terrainKeys = Array.from({ length: AREA }, (_, i) => (i % COLS) + ',' + Math.floor(i / COLS))
export function terrain(w: WorldState, id: number) {
  return ground(w).obstacles[terrainKeys[id % AREA]!]
}
export function lakeCell(w: WorldState, id: number) {
  return !w.space.hydrology && heightOf(id) === -1 && terrain(w, id) === 'water'
}
export function naturalRock(w: WorldState, id: number) {
  return (
    id >= 0 &&
    id < AREA &&
    terrain(w, id) === 'rock' &&
    !w.space.changed.has(id) &&
    !w.space.replacedRocks?.has(id)
  )
}
export function solid(w: WorldState, id: number) {
  if (id < 0) return true
  const z = heightOf(id)
  const original =
    z < 0 ? z < -(w.space.hydrology?.beds.get(id % AREA) ?? 0) : z === 0 && terrain(w, id) === 'rock'
  return original !== w.space.changed.has(id)
}
export function cellVolume(w: WorldState, id: number) {
  if (w.space.scale === METRIC) return CELL_L
  const { map, spaces } = w.atmosphere
  const z = heightOf(id)
  return (
    w.space.liters ??
    ((z >= 0 && z < map.layers ? spaces.get(id % AREA) : undefined) ?? map.base).volumeL / map.layers
  )
}
export function depositAt(s: Space, id: number) {
  let v = s.deposits.get(id)?.liters ?? 0
  if (s.grains.size) for (const a of s.grains.get(id) ?? []) if (a.settled) v += a.amount
  return v
}
// Every particle displaces volume once. Only settled particles raise the sill.
export function solidVolume(s: Space, id: number) {
  return (s.deposits.get(id)?.liters ?? 0) + grainVolume(s, id)
}
export function liquidAt(s: Space, id: number) {
  return s.liquids.get(id)?.liters ?? 0
}
// A floor-mounted intake samples the occupied voxel at its foot. From
// a bank it dips one level below the housing, 10% above the lower floor.
export function intakePoint(w: WorldState, id: number) {
  const s = w.space
  if (s.deposits.has(id) || panelAt(s, id, DOWN)) return { cell: id, height: 0, lip: 0 }
  const below = adjacent(s, id, DOWN)
  if (below < 0 || solid(w, below) || (!s.hydrology && s.liquids.has(id)))
    return { cell: id, height: 0, lip: 0 }
  // The intake spans the bottom tenth of the lower cell. Flow begins
  // only with the crown submerged, the last stroke may reach its lip.
  const height = litersAtDepth(0.1, cellVolume(w, below))
  return { cell: below, height, lip: height * 0.9 }
}
// A smaller residual gap cannot transport a gas parcel through a face.
// Keep the geometric volume / inventory of real sealed pockets separate.
export const MIN_VENT_L = 1e-7
// Dispersed solids and captured cake displace their actual crystal
// volume. They are not an impermeable slab at the bottom of a cell.
export function grainVolume(s: Space, id: number) {
  let v = 0
  if (s.grains.size) for (const a of s.grains.get(id) ?? []) v += a.amount
  return v
}
export function gasVolume(w: WorldState, id: number) {
  if (solid(w, id)) return 0
  const cap = cellVolume(w, id)
  const remaining = cap - liquidAt(w.space, id) - solidVolume(w.space, id)
  // A full column can differ by a few ULPs after splitting a mixed parcel.
  // Do not allocate background air in that rounding residue.
  return remaining > 4 * Number.EPSILON * cap ? remaining : 0
}
export function buildingAt(w: WorldState, id: number) {
  if (id < 0) return null
  const { x, y, z } = siteOf(id)
  const plane = z === w.level ? w : z === 0 ? ground(w) : w.space.levels.get(z)
  return plane?.grid[y]?.[x] ?? null
}

// Each face belongs to one physical link. Reserving a ramp on either
// endpoint also blocks the ordinary neighbour at the previous height.
export function planarPortFree(s: Space, id: number, d: Face) {
  if (!s.joints.size) return true
  const next = adjacent(s, id, d)
  return !s.joints.has(id * 6 + d) && (next < 0 || !s.joints.has(next * 6 + opposite[d]))
}
// A sealed feedthrough is serviced exactly once by the port solver.
export function blocksPlanar(w: WorldState, x: number, y: number, dir: number) {
  const s = w.space
  if ((!s.panels.size && !s.joints.size) || dir < 0 || dir > 3) return false
  const id = cellId(x, y, w.level),
    incoming = ((dir + 2) % 4) as Face
  return !!panelAt(s, id, incoming) || !planarPortFree(s, id, incoming)
}
