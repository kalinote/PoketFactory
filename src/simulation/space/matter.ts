import type { GameState, WorldState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { LiquidLayer, Space, WaterBoundary } from '@/core/types/space'
import { depositAt, intakePoint } from '@/world/space/geometry'
import { mixtureCapacity } from '../thermal/physics'
import { fluidEnthalpy } from '../fluid/balance'
import { readAir, storeAir } from '../environment/air'
import { addAmounts, byDensity, layer, liquidLayers, scaled } from '../fluid/liquids'

// Volumes can be vacated even in unloaded background air. Pin the actual gas
// inventory first, so a newly vacated litre is never filled from the default map.
export function pinAir(g: GameState, id: number) {
  if (g.world.media.has(id)) return
  const air = readAir(g, id)
  storeAir(g, id, air.amountSL, air.fractions, air.temp)
}

export function setLayers(s: Space, id: number, layers: LiquidLayer[]) {
  if (!layers.length) {
    s.liquids.delete(id)
    return
  }
  if (layers.length === 1) {
    s.liquids.set(id, { liters: layers[0]!.liters, layers })
    return
  }
  const liters = layers.reduce((sum, l) => sum + l.liters, 0)
  s.liquids.set(id, { liters, layers: layers.sort(byDensity) })
}

export function replaceLayer(
  s: Space,
  id: number,
  old: LiquidLayer,
  fluids: Amounts,
  temp: number,
  privateLayer = false,
) {
  const original = s.liquids.get(id)
  const before = original?.layers
  if (!before || (before.length === 1 && before[0] === old)) {
    for (const key in fluids)
      if (Object.hasOwn(fluids, key)) {
        // The only mutable case is a private intermediate created during
        // this very contact. Shared parcels always supply a fresh map.
        if (privateLayer && original && old.fluids === fluids) {
          original.liters = layer(fluids, temp, old).liters
          return
        }
        const parcel = layer(fluids, temp)
        s.liquids.set(id, { liters: parcel.liters, layers: [parcel] })
        return
      }
    s.liquids.delete(id)
    return
  }
  const layers = before.filter((l) => l !== old)
  for (const key in fluids) {
    if (Object.hasOwn(fluids, key)) {
      layers.push(layer(fluids, temp))
      break
    }
  }
  setLayers(s, id, layers)
}

// Only commit already admitted volume. Layer maps are immutable between
// transfers, so previews and multiple competing requests can share a snapshot.
export function addLiquid(s: Space, id: number, fluids: Amounts, temp: number, scale = 1) {
  if (!(scale > 0)) return
  const layers = [...(s.liquids.get(id)?.layers ?? [])]
  for (const part of liquidLayers(scale === 1 ? fluids : scaled(fluids, scale), temp)) {
    const i = layers.findIndex((l) => l.group === part.group)
    const prev = layers[i]
    if (!prev) layers.push(part)
    else {
      const contents = { ...prev.fluids }
      addAmounts(contents, part.fluids)
      const mixed = prev.temp + ((temp - prev.temp) * part.capacity) / (prev.capacity + part.capacity)
      layers[i] = layer(contents, mixed)
    }
  }
  setLayers(s, id, layers)
}

export interface Sample extends LiquidLayer {
  available: number
}

// Height expressed as L above the floor. A point outlet samples the layer
// covering it, never the whole vessel. Use top=true for a flooded roof.
export function sampleLiquid(s: Space, id: number, height = 0, top = false): Sample | undefined {
  const cell = s.liquids.get(id)
  if (!cell) return
  const floor = depositAt(s, id)
  if (height < floor - 1e-9 && !top) return
  let bottom = floor
  for (const item of cell.layers) {
    const high = bottom + item.liters
    if (top ? item === cell.layers.at(-1) : height < high) {
      return { ...item, available: top ? item.liters : Math.min(item.liters, high - height) }
    }
    bottom = high
  }
  return undefined
}

// A legacy intake may sit on the *roof* of an existing tunnel. Leave
// the roof solid. Only that historic connection may draw directly from
// the metered external supply, and only after downstream acceptance.
export function externalIntake(s: Space, id: number) {
  const h = s.hydrology
  if (h?.origin !== 'legacy' || h.beds.get(id) !== 0) return
  return h.boundaries.find((b) => b.xy === id && b.kind === 'legacy' && b.limit > 0)
}
export function bookBoundary(
  s: Space,
  b: WaterBoundary,
  fluids: Amounts,
  total: number,
  temp: number,
  n: number,
) {
  if (!(n > 0)) return
  const out = b.kind === 'outflow'
  b.total += n
  const energy = (fluidEnthalpy(fluids, temp) * n) / total
  b.heat += energy
  addAmounts(b.stock, fluids, n / total)
  addAmounts(s.materials[out ? 'out' : 'in'], fluids, n / total)
  s.ledger[out ? 'lakeOut' : 'lakeIn'] += n
  if (b.kind !== 'legacy') s.meters?.push({ kind: 'source', id: b.xy, liters: out ? -n : n })
  s.ledger[out ? 'carriedOut' : 'carriedIn'] += energy
}
export function pumpSample(w: WorldState, id: number) {
  const { cell, height, lip } = intakePoint(w, id)
  const sample = sampleLiquid(w.space, cell, height)
  if (sample && height > lip) {
    const low = sampleLiquid(w.space, cell, lip)
    if (low?.group === sample.group) sample.available = low.available
  }
  return { cell, sample }
}

// Debit a particular snapshot, even when other requests on this cell have
// already committed. Never use a new layer exposed by an earlier outlet.
export function takeLiquid(g: GameState, id: number, part: Sample, liters: number, exchange = false) {
  if (!(liters > 0)) return 0
  const s = g.world.space
  const current = s.liquids.get(id)?.layers.find((l) => l.group === part.group)
  if (!current) return 0
  let n = Math.min(current.liters, part.available, liters)
  for (const key in part.fluids) {
    n = Math.min(n, ((current.fluids[key] ?? 0) * part.liters) / part.fluids[key]!)
  }
  if (!(n > 0)) return 0
  // Equal-volume swaps do not open gas space. Pinning the intermediate
  // volume can turn a rounding gap into an explicit parcel in a full cell.
  if (!exchange) pinAir(g, id)
  const left = { ...current.fluids }
  for (const key in part.fluids) {
    const before = left[key]!
    const remaining = before - part.fluids[key]! * (n / part.liters)
    if (remaining <= before * 1e-14) delete left[key]
    else left[key] = remaining
  }
  // A closed loop may have returned hot liquid since this draw was
  // sampled. Debit the sampled heat too, keeping the return heat here.
  const remaining = current.temp === part.temp ? 0 : mixtureCapacity(left)
  const temp =
    remaining > 1e-10
      ? current.temp + ((current.temp - part.temp) * ((part.capacity * n) / part.liters)) / remaining
      : current.temp
  replaceLayer(s, id, current, left, temp)
  return n
}

export function recordLiquid(
  s: Space,
  dir: 'in' | 'out',
  part: Amounts,
  liters: number,
  total: number,
  temp: number,
  id?: number,
) {
  if (!(liters > 0)) return
  if (id !== undefined) s.meters?.push({ kind: 'pipe', id, liters: dir === 'in' ? liters : -liters })
  addAmounts(s.materials[dir], part, liters / total)
  s.ledger[dir === 'in' ? 'carriedIn' : 'carriedOut'] += (fluidEnthalpy(part, temp) * liters) / total
  if (dir === 'in') s.ledger.pipeIn += liters
  else s.ledger.pipeOut += liters
}
// Side slit. Each stratum keeps its own temperature, mobility and source
// quota. The dry/blocked part of the hole does not add to liquid throughput.
export function sampleSlit(s: Space, id: number, lo: number, hi: number) {
  const parts: { part: Sample; share: number; mid: number }[] = []
  const cell = s.liquids.get(id)
  if (!cell || hi <= lo) return parts
  let base = depositAt(s, id)
  for (const l of cell.layers) {
    const begin = Math.max(base, lo),
      end = Math.min(base + l.liters, hi)
    base += l.liters
    if (end <= begin) continue
    parts.push({
      part: { ...l, available: base - begin },
      share: (end - begin) / (hi - lo),
      mid: (begin + end) / 2,
    })
  }
  return parts
}
