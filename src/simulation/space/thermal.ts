import { disperse } from './bubbles'
import { wallBand, openBand } from '@/world/space/links'
import { Contacts, record, heatLinks, type Film, type Plate, type Endpoint } from './contacts'
import { detailedCells, surfaceContacts } from './channel'
import type { GameState } from '@/core/types/game'
import type { Face } from '@/core/types/space'
import { isPortClosed } from '@/buildings/masks'
import { AMBIENT_TEMP } from '@/data/balance'
import { areaFactor } from '@/data/scale'
import { plateCapacity, plateConductance } from '@/data/structure'
import {
  adjacent,
  buildingAt,
  cellVolume,
  depositAt,
  DOWN,
  gasVolume,
  opposite,
  panelAt,
  siteOf,
  solid,
  UP,
} from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { aperture, boundary, roomOpening, clearFace } from '@/world/space/links'
import { readAir, storeAir } from '../environment/air'
import { createThermalNodes } from '../thermal/nodes'
import { contactHeat, gasPressure } from '../thermal/physics'
import { vaporRules } from '@/data/phase'
import { FLUIDS } from '@/data/fluids'
import { dissolveSolids } from './solutions'
import { exchangeSolids } from './fusion'
import { DewContacts, phaseContact, SurfaceBatch } from './phase'

type ThermalStock = import('@/core/types/space').LiquidLayer | import('@/core/types/space').Deposit
class WallStep {
  readonly contacts: Contacts
  constructor(contacts: Contacts) {
    this.contacts = contacts
  }
  private pool: Film[] = []
  film(g: GameState, id: number) {
    let film = this.pool[this.air.length]
    const stock = readAir(g, id, false, undefined, undefined, film?.stock)
    if (!film) {
      film = { stock, film: 0, dew: false, changed: false, weight: 0 }
      this.pool.push(film)
    }
    let conductivity = 0,
      dew = false
    for (const key in stock.fractions) {
      conductivity += stock.fractions[key]! * FLUIDS[key]!.conductivity
      if (vaporRules.has(key)) dew = true
    }
    film.film = 12 * Math.sqrt(conductivity / 0.026)
    film.dew = dew
    film.changed = false
    film.weight = 0
    this.air.push(film)
    return film
  }
  reset(g: GameState) {
    // No parcel, bed, machine or activity flag survives the lease.
    for (const site of this.checked) site.idle = undefined
    for (const site of this.opened) {
      site.active = false
      site.cell = site.bed = site.film = undefined
    }
    for (const film of this.air) {
      const base = g.world.atmosphere.map.base
      film.stock.fractions = base.fractions
      film.stock.space = base
    }
    if (this.pool.length > Math.max(32, this.air.length * 2)) this.pool.length = this.air.length
    this.opened.length =
      this.checked.length =
      this.air.length =
      this.dew.length =
      this.films.length =
      this.factors.length =
      this.after.length =
        0
    this.machines.clear()
  }
  air: Film[] = []
  opened: Endpoint[] = []
  checked: Endpoint[] = []
  machines = new Map<number, ReturnType<typeof createThermalNodes>>()
  // Delay only the data needed for dew reservations. All plates must
  // publish heat before the first pressure-dependent request.
  dew: Plate[] = []
  films: Film[] = []
  factors: number[] = []
  after: (() => void)[] = []
}
function machine(g: GameState, id: number, dir: Face, step: WallStep) {
  const b = buildingAt(g.world, id)
  if (!b || isPortClosed(b, dir)) return null
  const { x, y, z } = siteOf(id)
  let machines = step.machines.get(z)
  if (!machines) step.machines.set(z, (machines = createThermalNodes(atLevel(g, z))))
  return machines.resolve(x, y, b)
}

function recordDew(q: number, g: GameState, p: Plate['p'], id: number, dt: number) {
  record(g, p, id, dt, q)
}
function wetContact(
  step: WallStep,
  plate: Plate,
  id: number,
  dt: number,
  body: ThermalStock,
  fraction: number,
  wet = 0,
) {
  const { p, k } = plate
  const area = p.fitting === 'wall' ? fraction : wallBand(p, wet, wet + fraction)
  wet += fraction
  if (!(fraction > 0) || body.temp === p.temp) return wet
  // The stock conductivity sets the film resistance in series
  // with the plate. Calibrated at unit thickness and reference film.
  const film = Math.max(0, Math.sqrt(0.6 / body.conductivity) - 1)
  const u = k / (1 + film / p.thickness)
  step.contacts.add(plate, id, body, body.temp, body.capacity, area * u, dt)
  return wet
}

function contact(g: GameState, plate: Plate, dt: number, step: WallStep, site: Endpoint, dir: Face) {
  const w = g.world,
    s = w.space,
    { p, k, ratio } = plate
  const id = site.id
  if (!site.active) {
    site.active = true
    step.opened.push(site)
    site.blocked = id < 0 || solid(w, id)
    if (!site.blocked) {
      site.cell = s.liquids.get(id)
      site.bed = s.deposits.get(id)
      site.volume = cellVolume(w, id)
    }
  }
  if (site.blocked) {
    // Unmodelled bedrock beyond the plate is a metered thermal boundary.
    step.contacts.add(plate, id, null, AMBIENT_TEMP, 2200, Math.min(4 * ratio, k), dt)
    return
  }
  if (p.fitting === 'heat') {
    const device = machine(g, id, dir, step)
    if (device) {
      step.contacts.add(plate, id, device, device.getT(), device.cap, k * p.opening, dt)
      return true
    }
  }
  const { cell, bed, volume } = site

  let wet = 0
  if (dir === DOWN) {
    const floor = bed ?? cell?.layers[0]
    if (floor) wet = wetContact(step, plate, id, dt, floor, 1)
  } else if (dir === UP) {
    const ceiling = cell?.layers.at(-1) ?? bed
    if (ceiling && gasVolume(w, id) <= 1e-7) wet = wetContact(step, plate, id, dt, ceiling, 1)
  } else {
    if (bed) wet = wetContact(step, plate, id, dt, bed, bed.liters / volume)
    if (s.grains.size) wet = depositAt(s, id) / volume
    if (cell) for (const l of cell.layers) wet = wetContact(step, plate, id, dt, l, l.liters / volume, wet)
  }
  if (wet >= 1) return
  const film = (site.film ??= step.film(g, id))
  const { stock } = film
  if (stock.volumeL <= 1e-7) return
  const factor = p.fitting === 'wall' ? 1 - wet : wallBand(p, wet, 1)
  const u = Math.min(k, ratio * film.film)
  step.contacts.add(plate, id, film, stock.temp, stock.capacity, u * factor, dt)

  if (film.dew && factor) {
    step.dew.push(plate)
    step.films.push(film)
    step.factors.push(factor * ratio * 0.06)
  }
  return false
}
function wall(g: GameState, plate: Plate, dt: number, step: WallStep) {
  const w = g.world,
    s = w.space
  const { p } = plate
  if (p.material !== plate.material || p.thickness !== plate.thickness) {
    plate.material = p.material
    plate.thickness = p.thickness
    plate.cap = plateCapacity(s.scale, p)
    plate.k = plateConductance(s.scale, p)
  }
  plate.weight = 0
  p.heat = p.otherHeat = 0

  const far = contact(g, plate, dt, step, plate.far, opposite[p.dir])
  const near = contact(g, plate, dt, step, plate.near, p.dir)
  const coupled = near || far
  if (p.fitting === 'heat')
    step.after.push(() => {
      p.message = !p.opening
        ? '热桥已断开'
        : !coupled
          ? '未接触热源或导热管'
          : Math.abs(p.heat!) < 1
            ? '等待温差'
            : p.heat! > 0
              ? '向内传热'
              : '向外传热'
    })
}

function exchange(a: ThermalStock, b: ThermalStock, mixing: number, dt: number) {
  if (Math.abs(a.temp - b.temp) < 1e-10) return
  const q = contactHeat(
    a.temp - b.temp,
    a.capacity,
    b.capacity,
    Math.min(a.capacity, b.capacity) * mixing,
    dt,
  )
  a.temp -= q / a.capacity
  b.temp += q / b.capacity
}
function convection(g: GameState, dt: number) {
  const w = g.world,
    s = w.space
  for (const id of detailedCells(s).sort((a, b) => a - b)) {
    const layers = s.liquids.get(id)!.layers
    const ratio = areaFactor(s, UP)
    const bed = s.deposits.get(id)
    if (bed) exchange(bed, layers[0]!, 0.35 * ratio, dt)
    for (let i = 1; i < layers.length; i++) exchange(layers[i - 1]!, layers[i]!, 0.08 * ratio, dt)
    for (const dir of [UP, 1, 2] as const) {
      const next = adjacent(s, id, dir)
      const right = s.liquids.get(next)
      if (!right) continue
      if (dir === UP && gasVolume(w, id) > 1e-7) continue
      const panel = panelAt(s, id, dir)
      const open = aperture(panel) * roomOpening(w, id, next, dir) * clearFace(w, id, dir, next, panel)
      if (!open) continue
      if (dir === UP) {
        const a = layers.at(-1)!,
          b = right.layers[0]!
        exchange(a, b, ratio * open * (a.temp > b.temp ? 0.8 : 0.08), dt)
      } else {
        let low = depositAt(s, id)
        for (const a of layers) {
          let base = depositAt(s, next)
          for (const b of right.layers) {
            const bottom = Math.max(low, base),
              top = Math.min(low + a.liters, base + b.liters)
            if (top > bottom) {
              const cap = cellVolume(w, id)
              const shared = panel?.span
                ? cap * openBand(panel, bottom / cap, top / cap) * roomOpening(w, id, next, dir)
                : open * (top - bottom)
              if (shared > 0) exchange(a, b, (0.08 * shared) / Math.min(a.liters, b.liters), dt)
            }
            base += b.liters
          }
          low += a.liters
        }
      }
    }
  }
}

const thermalBuffers = new WeakMap<GameState['world']['space'], WallStep>()
export function stepSpatialHeat(g: GameState, dt: number) {
  if (!(dt > 0)) return
  const s = g.world.space
  s.phaseRates.clear()
  s.phaseLimit.clear()
  // Deterministic contact order, also after importing or editing in reverse.
  const idle = (id: number) => {
    if (id < 0) return true
    // Ambient liquid and sediment have no temperature gradient across
    // an ambient wall. Still wake for a condensible gas, even at 25 °C.
    const liquid = s.liquids.get(id),
      bed = s.deposits.get(id)
    if (bed && bed.temp !== AMBIENT_TEMP) return false
    if (liquid) for (const layer of liquid.layers) if (layer.temp !== AMBIENT_TEMP) return false
    const local = g.world.media.get(id) ?? boundary(g.world, id)
    if (local.tempC !== AMBIENT_TEMP) return false
    for (const key in local.fractions) if (vaporRules.has(key)) return false
    return true
  }
  let step = thermalBuffers.get(s)
  if (!step) thermalBuffers.set(s, (step = new WallStep(new Contacts())))
  const cold = (site: Endpoint) => {
    if (site.idle === undefined) {
      site.idle = idle(site.id)
      step.checked.push(site)
    }
    return site.idle
  }
  try {
    for (const plate of heatLinks(s)) {
      const p = plate.p
      if (p.fitting === 'wall' && p.temp === AMBIENT_TEMP && cold(plate.near) && cold(plate.far)) {
        p.otherHeat = p.heat = 0
        continue
      }
      wall(g, plate, dt, step)
    }
    step.contacts.commit(g, dt)
    // Every face saw the same gas parcel. Publish its net heat once before
    // reserving any vapour, including the resulting change in pressure.
    for (const { stock, changed } of step.air)
      if (changed) {
        storeAir(g, stock.id, stock.amountSL, stock.fractions, stock.temp)
        stock.pressure = gasPressure(stock.amountSL, stock.volumeL, stock.temp)
      }
    if (step.dew.length) {
      const dew = new DewContacts()
      for (let i = 0; i < step.dew.length; i++) {
        const { p, cap } = step.dew[i]!
        const { stock } = step.films[i]!
        dew.add(g, stock.id, p, cap, step.factors[i]!, dt, recordDew, stock)
      }
      dew.commit()
    }
    for (const finish of step.after) finish()
  } catch (error) {
    step.contacts.reset()
    throw error
  } finally {
    step.reset(g)
  }
  convection(g, dt)
  const areas = disperse(g, dt)
  const active = detailedCells(s, false)
  // Each explicit layer has a unique cell. Only a co-located bed needs
  // deduplication. Preserve the original snapshot if a contact creates ice.
  const batch = new SurfaceBatch()
  const wet = s.deposits.size ? new Set(active) : undefined
  if (wet) for (const id of s.deposits.keys()) wet.add(id)
  for (const id of wet ?? active) {
    dissolveSolids(g, id)
    exchangeSolids(g, id, dt)
    phaseContact(g, id, dt, areaFactor(s, UP) + (areas?.get(id) ?? 0), batch)
  }
  for (const id of surfaceContacts(s)) phaseContact(g, id, dt, undefined, batch)
}
