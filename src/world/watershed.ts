import type { GameState, WorldState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { WaterBoundary, Watershed } from '@/core/types/space'
import { hashSeed, mulberry32 } from '@/core/random'
import { AREA } from '@/data/atmosphere'
import { AMBIENT_TEMP, COLS, PUMP_RATE_LS, ROWS } from '@/data/balance'
import { fluidEnthalpy } from '@/simulation/fluid/balance'
import { addAmounts, scaled } from '@/simulation/fluid/liquids'
import { addLiquid } from '@/simulation/space/matter'
import { lake } from '@/simulation/environment/boundaries'
import {
  adjacent,
  buildingAt,
  cellId,
  cellVolume,
  FACES,
  panelAt,
  siteOf,
  terrain,
  UP,
} from './space/geometry'
import { keyOf } from './grid'

// Map tuning only. All liquid movement uses the properties of the actual
// layers, including on a world configured with a different source mixture.
export const watershedProfile = {
  fractions: lake.background.fractions,
  temperature: AMBIENT_TEMP,
  lakeLevel: -0.16,
  head: -0.06,
  tail: -0.35,
  highWater: 0.24,
  sill: -0.58,
  inflow: 0.4, // upper limit per source, before head and mouth losses
  discharge: 0.22,
}

function boundary(xy: number, kind: WaterBoundary['kind'], level: number, limit: number): WaterBoundary {
  return {
    xy,
    kind,
    level,
    limit,
    temp: watershedProfile.temperature,
    fractions: { ...watershedProfile.fractions },
    heat: 0,
    total: 0,
    stock: {},
  }
}

// Keep every vein on the map when a new channel crosses an ore deposit.
// Replay the same relocation before loading player buildings. Old worlds
// never go through this pass.
export function applyChannel(w: WorldState, channel: Set<number>) {
  for (const xy of [...channel].sort((a, b) => a - b)) {
    const { x, y } = siteOf(xy)
    const key = keyOf(x, y)
    if (w.hubTiles.has(key)) throw Error('河道与交易中心重叠')
    const ore = w.ores[key]
    if (ore) {
      let best = Infinity,
        target = ''
      for (let i = 0; i < AREA; i++) {
        const ix = i % COLS,
          iy = Math.floor(i / COLS)
        const d = (ix - x) ** 2 + (iy - y) ** 2
        if (d >= best || channel.has(i)) continue
        const k = keyOf(ix, iy)
        if (w.obstacles[k] || w.ores[k] || w.hubTiles.has(k)) continue
        best = d
        target = k
      }
      if (!target) throw Error('无法为河道旁的矿脉分配空间')
      w.ores[target] = ore
      delete w.ores[key]
    }
    w.obstacles[key] = 'water'
  }
}

// A separate seed stream preserves the historic biome, hub and shoreline.
// Limit bends to one cell per row so opposite banks never meet diagonally.
// Layout 2 can reserve the river footprint before growing veins, including
// during restoration when all liquid inventories come from the save.
export function generateChannel(w: WorldState, target?: { h: Watershed; levels: Map<number, number> }) {
  const channel = target?.h.channel ?? new Set<number>()
  const rng = mulberry32(hashSeed(w.mapSeed + '|river:1'))
  const vertical = rng() < 0.5,
    flip = rng() < 0.5,
    reverse = rng() < 0.5
  const length = vertical ? ROWS : COLS,
    span = vertical ? COLS : ROWS
  const phase = rng() * Math.PI * 2,
    phase2 = rng() * Math.PI * 2
  const inset = 7 + Math.round(rng() * 3)
  const pool = 5 + Math.floor(rng() * (length - 12))
  let center = inset
  for (let t = 0; t < length; t++) {
    const a = reverse ? length - 1 - t : t
    const wave = Math.round(inset + 2.4 * Math.sin(t * 0.18 + phase) + 1.35 * Math.cos(t * 0.39 + phase2))
    center = t ? Math.min(center + 1, Math.max(center - 1, wave)) : wave
    const width = Math.cos(0.24 * t + phase) > 0.1 || Math.abs(t - pool) < 4 ? 2 : 1
    for (let k = -width; k <= width; k++) {
      const b = flip ? span - 1 - center - k : center + k
      const xy = vertical ? a * COLS + b : b * COLS + a
      const deep = Math.max(0, 3 - Math.abs(t - pool))
      const depth = Math.abs(k) === width ? 1 : k === 0 ? 3 + deep : 2 + Math.min(deep, 2)
      channel.add(xy)
      if (!target) continue
      const { h, levels } = target
      h.beds.set(xy, depth)
      const p = t / (length - 1)
      levels.set(xy, watershedProfile.head * (1 - p) + watershedProfile.tail * p)
      if (!k) {
        const cap = cellVolume(w, xy)
        if (!t)
          h.boundaries.push(
            boundary(xy, 'headwater', watershedProfile.highWater, cap * watershedProfile.inflow),
          )
        if (t === length - 1)
          h.boundaries.push(boundary(xy, 'outflow', watershedProfile.sill, cap * watershedProfile.discharge))
      }
    }
  }
  applyChannel(w, channel)
}

function shoreDepth(w: WorldState, xy: number) {
  const { x, y } = siteOf(xy)
  for (let r = 1; r < 6; r++) {
    for (let i = -r; i <= r; i++) {
      const dx = r - Math.abs(i)
      for (const j of [-dx, dx]) {
        if (w.obstacles[keyOf(x + j, y + i)] !== 'water') return r
      }
    }
  }
  return 6
}

// Preserve the original floor and side cover over every occupied tunnel.
// The old Z−1 lake boundary never had a deeper opening.
function protectWorks(w: WorldState, xy: number, depth: number) {
  const { x, y } = siteOf(xy),
    s = w.space
  for (let d = 1; d <= depth; d++) {
    const id = cellId(x, y, -d)
    if (s.changed.has(id) || buildingAt(w, id) || s.liquids.has(id) || s.deposits.has(id) || w.media.has(id))
      return d - 1
    for (const dir of FACES) {
      const near = adjacent(s, id, dir)
      if (near < 0 || (dir === UP && d === 1)) continue
      if (
        s.changed.has(near) ||
        buildingAt(w, near) ||
        panelAt(s, id, dir) ||
        s.liquids.has(near) ||
        s.deposits.has(near)
      )
        return d - 1
    }
  }
  return depth
}

export function initializeWatershed(
  game: GameState,
  origin: Watershed['origin'],
  fractions: Amounts = watershedProfile.fractions,
) {
  const w = game.world,
    s = w.space
  if (s.hydrology) return false
  if (w.level !== 0 || s.minZ >= 0) throw Error('水域需要地表和地下空间')
  const h: Watershed = {
    version: 1,
    origin,
    beds: new Map(),
    channel: new Set(),
    boundaries: [],
    initial: {},
    initialHeat: 0,
  }
  const levels = new Map<number, number>()
  if (origin === 'new') generateChannel(w, { h, levels })
  for (const source of h.boundaries) source.fractions = { ...fractions }
  for (let xy = 0; xy < AREA; xy++) {
    if (h.channel.has(xy) || terrain(w, xy) !== 'water') continue
    let depth = Math.min(-s.minZ, shoreDepth(w, xy))
    if (origin === 'legacy') {
      // Level one was already a wet bank. Do not deepen underneath a
      // floor-mounted socket, across old excavations or into an old cellar.
      depth = protectWorks(w, xy, depth)
      const pump = buildingAt(w, xy)?.type === 'pump'
      const archived = w.media.get(AREA + xy)
      if (pump || (!depth && archived)) {
        const source = boundary(xy, 'legacy', watershedProfile.lakeLevel, pump ? PUMP_RATE_LS : 0)
        source.fractions = { ...(!depth && archived ? archived.fractions : fractions) }
        h.boundaries.push(source)
      }
    }
    h.beds.set(xy, depth)
  }
  s.enabled = true
  s.hydrology = h
  // Fill after committing the geometry. Never charge this inventory to
  // production, deliveries, lake inflow or the player material ledger.
  for (const [xy, depth] of h.beds) {
    const { x, y } = siteOf(xy)
    const zTop = levels.get(xy) ?? watershedProfile.lakeLevel
    const old = w.media.get(AREA + xy)
    for (let z = -depth; z < 0; z++) {
      const id = cellId(x, y, z)
      if (s.changed.has(id) || buildingAt(w, id) || s.liquids.has(id) || s.deposits.has(id))
        throw Error('旧地下施工与水域冲突')
      const n = cellVolume(w, id) * Math.min(1, zTop - z)
      const mixed = old && z === -1 ? Math.min(n, lake.volume) : 0
      const fluids = scaled(fractions, n - mixed)
      if (mixed) addAmounts(fluids, old!.fractions, mixed)
      const temp = old ? w.envTempGrid[y]![x]! : watershedProfile.temperature
      addLiquid(s, id, fluids, temp)
      addAmounts(h.initial, fluids)
      h.initialHeat += fluidEnthalpy(fluids, temp)
    }
    w.media.delete(AREA + xy)
  }
  return true
}
