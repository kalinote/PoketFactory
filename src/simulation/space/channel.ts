import type { Amounts } from '@/core/types/material'
import type { WorldState } from '@/core/types/game'
import type { Face, LiquidCurrent, LiquidLayer, Space } from '@/core/types/space'
import { METRIC, faceSpeedMS } from '@/data/scale'
import { AREA } from '@/data/atmosphere'
import { AMBIENT_TEMP } from '@/data/balance'
import { liquidRules } from '@/data/phase'
import {
  adjacent,
  opposite,
  cellVolume,
  cellId,
  faceKey,
  panelAt,
  heightOf,
  solid,
  DOWN,
  UP,
} from '@/world/space/geometry'
import { getFluidPhasePoints } from '../fluid/properties'
import { drive, transfer, landingHead, type Momentum } from './momentum'
import { mobility, layer, scaled, addAmounts } from '../fluid/liquids'
import { absorption } from '../fluid/solutions'
import { measure } from './current'
import { addLiquid } from './matter'
import { fluidEnthalpy } from '../fluid/balance'
import { saturationBar, surfaceRate } from '../thermal/phase'

// For an exposed, isothermal column of a uniform liquid the hydrostatic
// head difference reduces to rho*g*(levelA-levelB). Summing the submerged
// faces before moving the surface parcels avoids moving the same fluid
// through the entire depth. Level, inventories and currents still belong
// to the regular MAT cells. A single disturbed face rejoins the full solve.
// At most four faces, each split at most once at the next storey.
// The array is allocated on first use, never attached to the world state.
class Parcels {
  count = 0
  fluid: (LiquidLayer | undefined)[] = new Array(8)
  liters = new Float64Array(8)
  append(fluid: LiquidLayer, n: number) {
    if (this.count >= 8) throw Error('incoming surface parcels exceed face count')
    this.fluid[this.count] = fluid
    this.liters[this.count++] = n
  }
  clear() {
    this.fluid.fill(undefined, 0, this.count)
    this.count = 0
  }
}
interface Column {
  dry?: boolean
  // Trace dissolved gases and small temperature gradients move with
  // their parcels. A pure, isothermal pair only needs the net volume.
  variable?: boolean
  sent?: number
  incoming?: Parcels
  id: number
  xy: number
  bed: number
  cap: number
  level: number
  key: string
  fluid?: LiquidLayer
  delta: number
  impact?: number
  current?: LiquidCurrent
  slow: boolean
  linked: number
}
// A reach is leased until the next substep. Only column geometry, the
// carrier and the three ID lists are read after resize. Release the fluid,
// flux and current references before publishing the reach. Never recycle
// a LiquidCurrent or a parcel that has been placed in an inventory.
class ChannelBuffers {
  columns: (Column | undefined)[] = new Array(AREA)
  slots: Column[] = []
  dirty = new Uint8Array(AREA)
  active: number[] = []
  fringe: number[] = []
  contacts: number[] = []
  used = 0
  revision = -1
  begin(s: Space, blocked: Uint8Array) {
    this.revision = s.revision
    this.used = this.active.length = this.fringe.length = this.contacts.length = 0
    this.dirty.set(blocked)
    this.columns.fill(undefined)
  }
  add(
    xy: number,
    id: number,
    cap: number,
    bed: number,
    level: number,
    fluid: LiquidLayer,
    key: string,
    dry: boolean,
  ) {
    let c = this.slots[this.used]
    if (!c) {
      c = { xy, id, cap, bed, level, fluid, key, delta: 0, slow: false, linked: 0 }
      this.slots.push(c)
    } else {
      c.xy = xy
      c.id = id
      c.cap = cap
      c.bed = bed
      c.level = level
      c.fluid = fluid
      c.key = key
      c.delta = 0
      c.slow = false
      c.linked = 0
      c.variable = false
      c.sent = 0
      c.impact = undefined
      c.current = undefined
    }
    c.dry = dry
    this.used++
    this.columns[xy] = c
    return c
  }
  finish() {
    for (let i = 0; i < this.used; i++) {
      const c = this.slots[i]!
      c.fluid = undefined
      c.current = undefined
      c.incoming?.clear()
    }
    if (this.slots.length > Math.max(64, this.used * 2)) this.slots.length = this.used
  }
}

const cache = new WeakMap<Space, ChannelBuffers>()
function activeReach(s: Space) {
  const r = cache.get(s)
  return r?.revision === s.revision ? r : undefined
}
const dissolved = new Map(absorption.map((rule) => [rule.key, rule.solvent]))
function quiet(key: string, stable: Map<string, boolean>) {
  let ok = stable.get(key)
  if (ok === undefined) {
    const rule = liquidRules.get(key)
    const phases = getFluidPhasePoints(key)
    const vapor = rule ? saturationBar(rule, AMBIENT_TEMP) : 0
    // Quiescent open-air exchanges below one microlitre per second
    // can sleep. Hot, volatile and supercooled liquids cannot.
    ok = !(phases.meltC >= AMBIENT_TEMP || phases.boilC <= AMBIENT_TEMP) && surfaceRate(vapor, vapor) < 1e-6
    stable.set(key, ok)
  }
  return ok
}

interface Terrain {
  revision: number
  panels: Space['panels']
  changed: Space['changed']
  beds: Int16Array
  blocked: Uint8Array
  walls: Set<number>
  neighbors: Int16Array
  drops: number[]
}
const terrainCache = new WeakMap<Space, Terrain>()
function topology(w: WorldState) {
  const s = w.space
  const old = terrainCache.get(s)
  if (old && old.revision === s.revision && old.panels === s.panels && old.changed === s.changed) return old
  const beds = new Int16Array(AREA)
  const blocked = new Uint8Array(AREA)
  const walls = new Set<number>()
  for (const p of s.panels.values()) {
    if (p.dir < 4 && p.fitting === 'wall') {
      walls.add(faceKey(s, p.cell % AREA, p.dir))
      continue
    }
    blocked[p.cell % AREA] = 1
    const other = adjacent(s, p.cell, p.dir)
    if (other >= 0) blocked[other % AREA] = 1
  }
  for (const id of s.changed) if (heightOf(id) > 0 && solid(w, id)) blocked[id % AREA] = 1
  for (let xy = 0; xy < AREA; xy++) {
    if (solid(w, xy)) {
      blocked[xy] = 1
      continue
    }
    let bed = 0
    while (bed > s.minZ && !solid(w, cellId(0, 0, bed - 1) + xy)) bed--
    beds[xy] = bed
  }
  // Topology stays constant between edits. Only faces between unequal beds
  // can be waterfalls, in the same row-major order as flow() below.
  const neighbors = new Int16Array(AREA * 4)
  const drops: number[] = []
  for (let xy = 0; xy < AREA; xy++) {
    for (let d = 0; d < 4; d++) {
      const other = adjacent(s, xy, d as Face)
      neighbors[xy * 4 + d] = other
      if ((d === 1 || d === 2) && other >= 0 && beds[xy] !== beds[other]) drops.push(-(xy * 2 + d))
    }
  }
  const value = {
    revision: s.revision,
    panels: s.panels,
    changed: s.changed,
    blocked,
    beds,
    walls,
    neighbors,
    drops,
  }
  terrainCache.set(s, value)
  return value
}

export function openColumn(w: WorldState, id: number) {
  const xy = id % AREA
  const a = w.atmosphere
  if (!a.map.base.opening || a.spaces.has(xy) || w.media.has(id) || topology(w).blocked[xy]) return false
  return heightOf(id) >= topology(w).beds[xy]!
}
function matches(a: Column | undefined, b: Column | undefined) {
  return !!(a && b && !a.slow && !b.slow && a.key === b.key && a.cap === b.cap)
}
export function coalesced(s: Space, id: number, other: number) {
  const r = activeReach(s)
  return r && matches(r.columns[id % AREA], r.columns[other % AREA])
}

// Record transfers from one immutable snapshot. At most 4 × 0.24
// cell volumes can leave in a step, so even a nearly empty top layer
// never needs to draw from more than one full layer below it.
function carry(s: Space, from: Column, to: Column, n: number) {
  const incoming = (to.incoming ??= new Parcels())
  const sent = from.sent ?? 0
  const top = Math.min(n, Math.max(0, from.fluid!.liters - sent))
  if (top > 0) incoming.append(from.fluid!, top)
  if (n > top) {
    const below = s.liquids.get(adjacent(s, from.id, DOWN))!
    incoming.append(below.layers[0]!, n - top)
  }
  from.sent = sent + n
}

function resize(s: Space, c: Column) {
  const { cap, key, incoming } = c,
    fluid = c.fluid!
  let id = c.id
  // All faces of a variable donor were sampled above. Only the pure
  // flows of the same carrier can be netted before receiving parcels.
  let delta = c.delta
  if (c.variable) delta = -(c.sent ?? 0)
  else if (incoming) for (let i = 0; i < incoming.count; i++) delta -= incoming.liters[i]!
  let n = (c.dry ? 0 : fluid.liters) + delta
  // Most surface transfers stay within a single miscible layer. Mix
  // the immutable incoming parcels with the retained fraction once,
  // rather than sorting and rebuilding the same cell for every face.
  // Cross-storey transfers still split at the actual floor and ceiling.
  if (incoming?.count && !c.dry && n >= 0 && n < cap) {
    let total = n
    for (let i = 0; i < incoming.count; i++) {
      if (incoming.fluid[i]!.group !== fluid.group) {
        total = Infinity
        break
      }
      total += incoming.liters[i]!
    }
    if (total <= cap && total > 0) {
      const stock = n > 0 ? scaled(fluid.fluids, n / fluid.liters) : {}
      let temp = fluid.temp,
        capacity = fluid.capacity * (n / fluid.liters)
      for (let i = 0; i < incoming.count; i++) {
        const part = incoming.fluid[i]!
        const ratio = incoming.liters[i]! / part.liters
        const heat = part.capacity * ratio
        addAmounts(stock, part.fluids, ratio)
        capacity += heat
        temp += ((part.temp - temp) * heat) / capacity
      }
      const mixed = layer(stock, temp)
      s.liquids.set(id, { liters: mixed.liters, layers: [mixed] })
      return
    }
  }
  if (delta) {
    if (n <= 0) {
      s.liquids.delete(id)
      if (n < -1e-10) {
        id = adjacent(s, id, DOWN)
        n += s.liquids.get(id)!.liters
        set(id, n)
      } else n = 0
    } else if (n > cap) {
      set(id, cap)
      n -= cap
      id = adjacent(s, id, UP)
      set(id, n)
    } else set(id, n)
  }
  if (incoming) {
    for (let i = 0; i < incoming.count; i++) {
      const part = incoming.fluid[i]!,
        liters = incoming.liters[i]!
      const first = Math.min(liters, Math.max(0, cap - n))
      if (first > 0) addLiquid(s, id, part.fluids, part.temp, first / part.liters)
      n += first
      if (first < liters) {
        id = adjacent(s, id, UP)
        n = liters - first
        addLiquid(s, id, part.fluids, part.temp, n / part.liters)
      }
    }
  }
  function set(at: number, liters: number) {
    const old = c.variable ? s.liquids.get(at)?.layers[0] : undefined
    const next = old
      ? layer(scaled(old.fluids, liters / old.liters), old.temp)
      : layer({ [key]: liters }, AMBIENT_TEMP)
    s.liquids.set(at, { liters: next.liters, layers: [next] })
  }
}

// Check both key sets, including trace species absent from the background.
// No rounding of temperature, pressure or concentration is used for reuse.
function deviates(gas: Amounts, base: Amounts, stored: number) {
  for (const key in base) if (Math.abs((gas[key] ?? 0) - base[key]!) * stored >= 0.05) return true
  for (const key in gas) if (!(key in base) && Math.abs(gas[key]!) * stored >= 0.05) return true
  return false
}

// Return the work set for the general face solver. The active fringe
// includes empty banks, tunnels, other mixtures, and all non-open faces.
export function stepChannels(w: WorldState, dt: number, previous: Momentum = w.space.momentum ?? new Map()) {
  const next = (w.space.momentum = new Map<number, number>())
  const s = w.space
  if (
    !s.hydrology ||
    !s.liquids.size ||
    !w.atmosphere.map.base.opening ||
    w.atmosphere.map.base.tempC !== AMBIENT_TEMP
  ) {
    cache.delete(s)
    return
  }
  const { blocked, beds, walls, neighbors, drops } = topology(w)
  const r = cache.get(s) ?? new ChannelBuffers()
  r.begin(s, blocked)
  const { columns, active, fringe, dirty, contacts } = r
  for (const id of s.deposits.keys()) dirty[id % AREA] = 1
  for (const id of s.grains.keys()) dirty[id % AREA] = 1
  // An open column has a free path to ambient air. Use the same
  // residual tolerances as the sky solver. Even a trace component is
  // accounted for at the boundary, rather than silently replaced.
  const atm = w.atmosphere
  const a = atm.map.base
  // Scope derived material properties to one immutable transport batch.
  const stable = new Map<string, boolean>()
  const background = Object.keys(a.fractions)
  const heat = fluidEnthalpy(a.fractions, a.tempC)
  w.media.forEach((gas, id) => {
    const xy = id % AREA
    if (
      heightOf(id) > 0 ||
      heightOf(id) < beds[xy]! ||
      dirty[xy] ||
      atm.spaces.has(xy) ||
      (!s.liquids.has(id) && !s.changed.has(id))
    )
      return
    const stored = gas.amountSL ?? 0
    const temp = gas.tempC ?? a.tempC
    if (stored > 0 && (Math.abs(temp - a.tempC) >= 0.02 || deviates(gas.fractions, a.fractions, stored))) {
      dirty[xy] = 1
      return
    }
    const free = cellVolume(w, id) - (s.liquids.get(id)?.liters ?? 0)
    const nominal = (free * a.amountSL) / a.volumeL
    for (let i = 0; i < background.length; i++) {
      const key = background[i]!
      const diff = nominal * a.fractions[key]! - stored * (gas.fractions[key] ?? 0)
      const amounts = diff > 0 ? atm.imported : atm.exported
      if (diff) amounts[key] = (amounts[key] ?? 0) + Math.abs(diff)
    }
    for (const key in gas.fractions)
      if (!(key in a.fractions) && stored) {
        atm.exported[key] = (atm.exported[key] ?? 0) + stored * gas.fractions[key]!
      }
    s.ledger.atmosphericHeat += nominal * heat - stored * fluidEnthalpy(gas.fractions, temp)
    w.media.delete(id)
  })
  for (const xy of w.atmosphere.spaces.keys()) dirty[xy % AREA] = 1
  s.liquids.forEach((cell, id) => {
    const xy = id % AREA
    if (dirty[xy]) return
    const z = heightOf(id),
      l = cell.layers[0]!
    if (z > 0 || z < beds[xy]! || cell.layers.length !== 1 || Math.abs(l.temp - AMBIENT_TEMP) >= 0.02) {
      dirty[xy] = 1
      return
    }
    // Preserve the original carrier selection and the 0.5% limit.
    let count = 0,
      key: string | undefined,
      solvent: string | undefined
    for (const k in l.fluids) {
      count++
      if (!key && l.fluids[k]! >= 0.995 * l.liters) key = k
      else {
        const host = dissolved.get(k)
        if (!host || (solvent && host !== solvent)) {
          key = undefined
          break
        }
        solvent = host
      }
    }
    let c = columns[xy]
    if (
      !key ||
      dissolved.has(key) ||
      (solvent && key !== solvent) ||
      !quiet(key, stable) ||
      (c && c.key !== key)
    ) {
      dirty[xy] = 1
      return
    }
    const cap = cellVolume(w, id)
    if (!c) {
      c = r.add(xy, id, cap, beds[xy]!, z + l.liters / cap, l, key, false)
    } else if (z > heightOf(c.id)) {
      if (c.cap !== cap || Math.abs(c.fluid!.liters - cap) > 1e-8) dirty[xy] = 1
      c.id = id
      c.level = z + l.liters / cap
      c.fluid = l
    } else if (Math.abs(l.liters - cap) > 1e-8) dirty[xy] = 1
    if (count > 1 || l.temp !== AMBIENT_TEMP) c.variable = true
    if (z !== beds[xy] && !s.liquids.has(adjacent(s, id, DOWN))) dirty[xy] = 1
  })
  if (!r.used) {
    // Every wet cell requires the full solve. No open columns can
    // accept parcels, so there are no surface faces to enumerate.
    for (const id of s.liquids.keys()) active.push(id)
    cache.set(s, r)
    r.finish()
    return r
  }
  // A raised free surface spanning the bank needs individual face flows
  // both below and above the datum. Recheck on each step, including undo.
  for (let i = 0; i < r.used; i++) {
    const c = r.slots[i]!
    c.slow = !!dirty[c.xy] || c.level > 0.5 || (c.bed < 0 && c.level > 0)
  }
  // At an empty unobstructed bank material falls to the actual bed. If
  // unlike substances compete for it the regular allocator owns that face.
  for (let i = 0; i < columns.length; i++) {
    const c = columns[i]
    if (c && !c.slow && !c.dry) {
      for (let d = 0; d < 4; d++) {
        const xy = neighbors[4 * c.xy + d]!
        if (xy < 0 || dirty[xy] || beds[xy]! >= c.level - 1e-6) continue
        const dest = columns[xy]
        if (dest) {
          if (dest.dry && dest.key !== c.key) dest.slow = true
          continue
        }
        const bed = beds[xy]!,
          id = cellId(0, 0, bed) + xy
        if (w.media.has(id)) continue
        r.add(xy, id, cellVolume(w, id), bed, bed, c.fluid!, c.key, true)
      }
    }
  }
  cache.set(s, r)
  // Project last step's waterfall onto the receiving column before
  // evaluating any outgoing faces. This is independent of iteration order.
  for (const key of drops) {
    const q = previous.get(key)
    if (!q) continue
    const xy = Math.floor((-key - 1) / 2)
    const other = neighbors[4 * xy + (key % 2 ? 1 : 2)]!
    const src = columns[q > 0 ? xy : other],
      dst = columns[q > 0 ? other : xy]
    if (!src || !dst || dst.dry || src.bed <= dst.level || !matches(src, dst)) continue
    const flux = Math.abs(q) * mobility(src.fluid!.viscosity)
    dst.impact = (dst.impact ?? 0) + landingHead(flux, src.bed - dst.level)
  }
  function flow(a: Column, b: Column, d: 1 | 2) {
    const key = -(a.xy * 2 + d)
    const edge = Math.max(a.bed, b.bed)
    // The dry fall below the lip exerts no suction or back pressure.
    const diff =
      (a.level >= edge ? a.level + (a.impact ?? 0) : edge) -
      (b.level >= edge ? b.level + (b.impact ?? 0) : edge)
    const previousFlow = previous.get(key) ?? 0
    if (diff === 0 && previousFlow === 0) return
    const velocity = drive(previousFlow, diff, dt)
    if (Math.abs(velocity) < 1e-8) return
    const src = velocity > 0 ? a : b
    const wet = src.level - edge
    if (wet <= 0) return
    const depth = Math.ceil(wet)
    let lip = edge
    let width = depth
    let exposed = wet
    // A solid partition only blocks the storeys it actually spans.
    // A stream can cross over a low wall or under a suspended one.
    let available = wet
    if (walls.size && walls.has(faceKey(s, a.xy, d))) {
      width = 0
      exposed = 0
      for (let z = edge; z < src.level; z++) {
        if (panelAt(s, cellId(0, 0, z) + a.xy, d)) continue
        if (!width) {
          lip = z
          available = src.level - z
        }
        width++
        exposed += Math.min(1, src.level - z)
      }
      if (!width) return
    }
    const sign = velocity > 0 ? 1 : -1
    const dst = velocity > 0 ? b : a
    const speed = mobility(src.fluid!.viscosity)
    const n = (transfer(velocity * speed, available, dt) * src.cap * width) / depth
    if (n < 1e-8) return
    next.set(key, (sign * n) / (src.cap * dt * speed))
    const dir = sign > 0 ? d : opposite[d]
    const ms = s.scale === METRIC ? faceSpeedMS(n / dt, dir, exposed) : undefined
    src.current = measure(src.current, dir, -n / dt, undefined, ms === undefined ? undefined : -ms)
    dst.current = measure(dst.current, opposite[dir], n / dt, lip > dst.level ? lip : undefined, ms)
    if (a.variable || b.variable) carry(s, src, dst, n)
    a.delta -= sign * n
    b.delta += sign * n
  }
  // Stable row-major graph, one signed flux per edge. The bounded
  // coefficient shares capacity between all four simultaneous neighbours.
  for (let i = 0; i < columns.length; i++) {
    const c = columns[i]
    if (c && !c.slow) {
      for (let side = 1; side <= 2; side++) {
        const d = side as 1 | 2
        const xy = neighbors[4 * c.xy + d]!
        if (xy < 0) continue
        const near = columns[xy]
        if (near && matches(c, near)) {
          c.linked++
          near.linked++
          flow(c, near, d)
        }
      }
    }
  }
  for (let i = 0; i < columns.length; i++) {
    const c = columns[i]
    if (c && !c.slow && c.current) {
      if (c.delta || c.incoming?.count) resize(s, c)
      const at =
        c.fluid!.liters + c.delta > c.cap && !c.dry
          ? adjacent(s, c.id, UP)
          : s.liquids.has(c.id)
            ? c.id
            : adjacent(s, c.id, DOWN)
      s.currents.set(at, c.current)
      s.flows.set(at, c.delta / dt)
    }
  }
  s.liquids.forEach((_cell, id) => {
    const c = columns[id % AREA]
    if (!c || c.slow) {
      active.push(id)
      return
    }
    // Merging the pressure solve does not suspend desorption, heat
    // exchange or phase changes on a non-uniform exposed surface.
    if ((c.variable || c.incoming?.count) && !s.liquids.has(adjacent(s, id, UP))) contacts.push(id)
    // Four shared faces leave no edge for the detailed solver.
    if (c.linked === 4) return
    for (let d = 0; d < 4; d++) {
      const other = neighbors[4 * c.xy + d]!
      if (other >= 0 && !matches(c, columns[other]) && !solid(w, id - c.xy + other)) {
        fringe.push(id)
        break
      }
    }
  })
  r.finish()
  return r
}

export function surfaceContacts(s: Space) {
  return activeReach(s)?.contacts ?? []
}

export function detailedCells(s: Space, fringe = true, omit?: Set<number>) {
  const r = activeReach(s)
  if (!r && !omit?.size) return [...s.liquids.keys()]
  const ids: number[] = []
  if (!r) {
    for (const id of s.liquids.keys()) if (!omit!.has(id)) ids.push(id)
  } else {
    for (const id of r.active) if (!omit?.has(id) && s.liquids.has(id)) ids.push(id)
    if (fringe) for (const id of r.fringe) if (!omit?.has(id) && s.liquids.has(id)) ids.push(id)
  }
  return ids
}
