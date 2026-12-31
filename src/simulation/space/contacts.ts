import type { GameState } from '@/core/types/game'
import type { Deposit, LiquidCell, LiquidLayer, Panel, Space } from '@/core/types/space'
import { areaFactor } from '@/data/scale'
import { plateCapacity, plateConductance } from '@/data/structure'
import { adjacent } from '@/world/space/geometry'
import { surfaces } from '@/world/space/sections'
import type { AirSample } from '../environment/air'
import { contactHeat } from '../thermal/physics'
import type { ThermalNode } from '../thermal/nodes'
import { recordHeat } from './process'

export interface Film {
  stock: AirSample
  film: number
  dew: boolean
  changed: boolean
  weight: number
}
export interface Endpoint {
  id: number
  idle?: boolean
  active: boolean
  blocked: boolean
  volume: number
  film?: Film
  cell?: LiquidCell
  bed?: Deposit
}
export interface Plate {
  p: Panel
  near: Endpoint
  far: Endpoint
  material: Panel['material']
  thickness: number
  ratio: number
  cap: number
  k: number
  weight: number
}
function index(s: Space) {
  const sites = new Map<number, Endpoint>()
  function endpoint(id: number) {
    let site = sites.get(id)
    if (!site) {
      site = { id, active: false, blocked: false, volume: 0 }
      sites.set(id, site)
    }
    return site
  }
  const faces: Plate[] = surfaces(s).faces.map((p) => ({
    p,
    near: endpoint(p.cell),
    far: endpoint(adjacent(s, p.cell, p.dir)),
    material: p.material,
    thickness: p.thickness,
    ratio: areaFactor(s, p.dir),
    cap: plateCapacity(s.scale, p),
    k: plateConductance(s.scale, p),
    weight: 0,
  }))
  return { revision: s.revision, scale: s.scale, panels: s.panels, min: s.minZ, max: s.maxZ, faces }
}
const plates = new WeakMap<Space, ReturnType<typeof index>>()
// Geometry and plate constants persist across steps. The wet area, coil
// state, stock, temperatures and transfer weights are always read afresh.
export function heatLinks(s: Space) {
  let found = plates.get(s)
  if (
    !found ||
    found.revision !== s.revision ||
    found.panels !== s.panels ||
    found.faces.length !== s.panels.size ||
    found.min !== s.minZ ||
    found.max !== s.maxZ ||
    found.scale !== s.scale
  ) {
    found = index(s)
    plates.set(s, found)
  }
  return found.faces
}

export function record(g: GameState, p: Panel, id: number, dt: number, q: number) {
  if (g.world.space.process) recordHeat(g.world.space, p, id, q)
  if (id === p.cell) p.heat! += q / dt
  else p.otherHeat! += q / dt
}
type Body = Deposit | LiquidLayer | ThermalNode | Film
interface Edge {
  plate: Plate
  body: Body | null
  id: number
  heat: number
  weight: number
}
// Accumulate weights on the plate and the other finite body in original
// face order. Each bedrock contact has its own external reservoir.
export class Contacts {
  private weights = new Map<Body, number>()
  private edges: Edge[] = []
  add(plate: Plate, id: number, body: Body | null, t: number, capacity: number, k: number, dt: number) {
    const a = plate.cap,
      start = plate.p.temp
    if (start === t || k <= 0 || a <= 0 || capacity <= 0) return
    const cap = contactHeat(1, a, capacity, k, dt)
    const weight = cap * (1 / a + 1 / capacity)
    plate.weight += weight
    if (body && 'stock' in body) body.weight += weight
    else if (body) this.weights.set(body, (this.weights.get(body) ?? 0) + weight)
    this.edges.push({ plate, body, id, heat: cap * (start - t), weight })
  }
  commit(g: GameState, dt: number) {
    const ledger = g.world.space.ledger
    for (const { plate, body, id, heat, weight } of this.edges) {
      const p = plate.p
      let q =
        heat /
        Math.max(1, plate.weight, body ? ('stock' in body ? body.weight : this.weights.get(body)!) : weight)
      if (body && 'stock' in body) {
        q = Math.min((4000 - body.stock.temp) * body.stock.capacity, q)
        if (Math.abs(q) <= 1e-8) continue
      }
      p.temp -= q / plate.cap
      record(g, p, id, dt, q)
      if (!body || 'setT' in body) {
        if (body) body.setT(body.getT() + q / body.cap)
        if (q < 0) ledger.heatIn += -q
        else ledger.heatOut -= -q
      } else if ('stock' in body) {
        body.stock.temp += q / body.stock.capacity
        body.changed = true
      } else body.temp += q / body.capacity
    }
    this.edges.length = 0
    this.weights.clear()
  }
}
