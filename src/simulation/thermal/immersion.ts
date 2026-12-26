import type { Building, Container, Tank } from '@/core/types/building'
import type { GameState, WorldState } from '@/core/types/game'
import type { Deposit, LiquidLayer } from '@/core/types/space'
import { HEAT_PIPE_CAPACITY, HEAT_TO_KW, HEAT_PIPE_AMBIENT_LOSS } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { vessels } from '@/data/vessels'
import { hasPerk } from '@/progression/contracts'
import { cellId, cellVolume, FACES, heightOf, gasVolume, siteOf } from '@/world/space/geometry'
import { segmentLength, shoulderLength, LEVEL_M } from '@/data/scale'
import { joint } from '@/world/space/lines'
import { readAir, storeAir } from '../environment/air'
import { coolAndEmitEnvHeat, getEnvWindSpeed } from '../environment/temperature'
import { retainedHeat } from '../fluid/solids'
import { contactHeat, mixtureCapacity } from './physics'

type Line = Exclude<Container, Tank> | Building<'heat_pipe'>
type Body = LiquidLayer | Deposit
interface Contact {
  id: number
  area: number
  body?: Body
}
export function filmHeat(diff: number, cap: number, body: Body, conductance: number, dt: number) {
  const k = Math.min(2, Math.sqrt(body.conductivity / 0.6))
  return contactHeat(diff, cap, body.capacity, conductance * k, dt)
}
// Contact with an external stock transfers actual sensible energy. Include
// the material retained in the wall, even if the mobile phase is empty.
export function lineCapacity(b: Line) {
  if (b.type === 'heat_pipe') return HEAT_PIPE_CAPACITY
  return (
    vessels[b.type].wallCapacity +
    mixtureCapacity(b.fluids) +
    mixtureCapacity(b.held) +
    retainedHeat(b.frozen)
  )
}

const diameter = 0.25
// Cumulative area below h for a band of thickness d whose lower edge
// varies linearly from lo to hi. Integrate the clipped width analytically
// so thin strata, including the very last drop, are not skipped.
function fraction(h: number, lo: number, hi: number) {
  if (h <= lo) return 0
  if (h >= hi + diameter) return 1
  if (lo === hi) return (h - lo) / diameter
  const square = (n: number) => (n > 0 ? n * n : 0)
  const curve = (t: number) => square(t - lo) - square(t - hi)
  return (curve(h) - curve(h - diameter)) / (2 * diameter * (hi - lo))
}
export function wallContacts(w: WorldState, id: number) {
  const s = w.space
  const parts: Contact[] = []
  const sample = (at: number, lo: number, hi: number, weight: number) => {
    const volume = cellVolume(w, at)
    let h = 0
    const overlap = (height: number, body?: Body) => {
      const share = (fraction(height, lo, hi) - fraction(h, lo, hi)) * weight
      if (share > 1e-12) parts.push({ id: at, area: share, body })
      h = height
    }
    const deposit = s.deposits.get(at)
    if (deposit) overlap(deposit.liters / volume, deposit)
    const cell = s.liquids.get(at)
    if (cell) for (const layer of cell.layers) overlap(Math.min(1, h + layer.liters / volume), layer)
    if (h < 1 && gasVolume(w, at) > 0) overlap(1)
  }
  // Each joint contributes half a span. The sub-floor part of a descending
  // shoulder belongs to the lower open voxel, never to the soil behind it.
  const links: number[] = []
  if (s.joints.size)
    for (const d of FACES) {
      const to = joint(s, id, d)
      if (to !== undefined) links.push(to)
    }
  const n = Math.max(2, links.length),
    z = heightOf(id)
  if (links.length < n) sample(id, 0, 0, 1 - links.length / n)
  for (const to of links) {
    const dz = heightOf(to) - z
    if (Math.abs(dz) > 1) {
      // Split the return at half its actual length, then integrate each
      // storey of the vertical run and its final sloped shoulder. A
      // thin film can straddle a storey boundary on either side.
      const low = siteOf(dz > 0 ? id : to),
        high = dz > 0 ? to : id
      const rise = Math.abs(dz)
      const half = segmentLength(s, 1, rise) / 2
      const start = dz > 0 ? 0 : half,
        end = start + half
      for (let layer = 0; layer < rise; layer++) {
        const len = layer + 1 === rise ? shoulderLength(s) : LEVEL_M
        const a = Math.max(start, layer),
          b = Math.min(end, layer + len)
        if (a >= b) continue
        const lo = (a - layer) / len,
          hi = (b - layer) / len
        const area = (b - a) / half / n
        sample(cellId(low.x, low.y, low.z + layer), lo, hi, area)
        if (hi + diameter > 1)
          sample(layer + 1 === rise ? high : cellId(low.x, low.y, low.z + layer + 1), lo - 1, hi - 1, area)
      }
    } else if (dz > 0) sample(id, 0, 0.5, 1 / n)
    else {
      sample(to, 0.5, 1, 1 / n)
      sample(id, -0.5, 0, 1 / n)
    }
  }
  return parts
}

export function wallReading(w: WorldState, id: number, parts = wallContacts(w, id)) {
  const keys = new Set<string>()
  let wet = 0,
    buried = 0
  for (const { area, body } of parts) {
    if (!body) continue
    if ('fluids' in body) {
      wet += area
      for (const k of Object.keys(body.fluids)) keys.add(k)
    } else buried += area
  }
  return { wet: Math.min(1, wet), buried: Math.min(1, buried), media: [...keys] }
}
export function exchangeLine(game: GameState, x: number, y: number, b: Line, dt: number) {
  const w = game.world,
    s = w.space,
    id = cellId(x, y, w.level)
  const spec = b.type === 'heat_pipe' ? undefined : vessels[b.type]
  const rate = spec
    ? Math.min(spec.cooling, hasPerk(game, 'hx_fins') ? 0.0225 : Infinity)
    : HEAT_PIPE_AMBIENT_LOSS
  const cap = lineCapacity(b)
  const wet = s.liquids.has(id) || s.deposits.has(id)
  const parts = wet || s.joints.size ? wallContacts(w, id) : []
  const initial = b.temp
  if (!parts.some((part) => part.body)) {
    b.temp = coolAndEmitEnvHeat(game, x, y, b.temp, dt, rate, spec?.coupling ?? 0.22)
  } else {
    for (const { id: at, body, area } of parts) {
      const k = cap * area * rate * (spec?.contactArea ?? 1)
      let q: number
      if (body) {
        q = filmHeat(b.temp - body.temp, cap, body, 4 * k, dt)
        if (q) body.temp += q / body.capacity
      } else {
        const air = readAir(game, at)
        if (!air.capacity) continue
        let conductivity = 0
        for (const key in air.fractions)
          conductivity += air.fractions[key]! * (FLUIDS[key]?.conductivity ?? 0)
        const wind = 1 + 1.45 * getEnvWindSpeed(game, x, y)
        q = contactHeat(b.temp - air.temp, cap, air.capacity, k * wind * Math.sqrt(conductivity / 0.026), dt)
        if (q) storeAir(game, at, air.amountSL, air.fractions, air.temp + q / air.capacity)
      }
      if (!q) continue
      b.temp -= q / cap
      if (q > 0) s.ledger.heatIn += q
      else s.ledger.heatOut -= q
    }
  }
  b.wallKW = dt > 0 ? ((b.temp - initial) * cap * HEAT_TO_KW) / dt : 0
}
