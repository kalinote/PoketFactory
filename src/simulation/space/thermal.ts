import { filmHeat } from '../thermal/immersion'
import { detailedCells, surfaceContacts } from './channel'
import type { GameState } from '@/core/types/game'
import type { Face, Panel } from '@/core/types/space'
import { isPortClosed } from '@/buildings/masks'
import { AMBIENT_TEMP } from '@/data/balance'
import { areaFactor } from '@/data/scale'
import { plateCapacity, plateConductance } from '@/data/structure'
import {
  adjacent,
  buildingAt,
  cellVolume,
  DOWN,
  gasVolume,
  opposite,
  panelAt,
  siteOf,
  solid,
  UP,
} from '@/world/space/geometry'
import { surfaces } from '@/world/space/sections'
import { atLevel } from '@/world/space/levels'
import { aperture, boundary, roomOpening, clearFace } from '@/world/space/links'
import { readAir, storeAir } from '../environment/air'
import { createThermalNodes } from '../thermal/nodes'
import { contactHeat } from '../thermal/physics'
import { vaporRules } from '@/data/phase'
import { FLUIDS } from '@/data/fluids'
import { dissolveSolids } from './solutions'
import { exchangeSolids } from './fusion'
import { condense, phaseContact } from './phase'

type ThermalStock = import('@/core/types/space').LiquidLayer | import('@/core/types/space').Deposit
function meter(g: GameState, q: number) {
  const l = g.world.space.ledger
  if (q > 0) l.heatIn += q
  else l.heatOut -= q
}
function machine(g: GameState, id: number, dir: Face) {
  const b = buildingAt(g.world, id)
  if (!b || isPortClosed(b, dir)) return null
  const { x, y, z } = siteOf(id)
  return createThermalNodes(atLevel(g, z)).resolve(x, y, b)
}

function wall(g: GameState, p: Panel, dt: number) {
  const w = g.world,
    s = w.space
  const ratio = areaFactor(s, p.dir)
  const cap = plateCapacity(s.scale, p)
  const k = plateConductance(s.scale, p)
  const other = adjacent(s, p.cell, p.dir)
  let coupled = 0
  const contact = (id: number, dir: Face) => {
    if (id < 0 || solid(w, id)) {
      // Unmodelled bedrock beyond the plate is a metered thermal boundary.
      const q = contactHeat(p.temp - AMBIENT_TEMP, cap, 2200, Math.min(4 * ratio, k), dt)
      p.temp -= q / cap
      meter(g, -q)
      return q
    }
    if (p.fitting === 'heat') {
      const device = machine(g, id, dir)
      if (device) {
        coupled++
        const q = contactHeat(p.temp - device.getT(), cap, device.cap, k * p.opening, dt)
        p.temp -= q / cap
        device.setT(device.getT() + q / device.cap)
        meter(g, -q)
        return q
      }
    }
    const cell = s.liquids.get(id),
      bed = s.deposits.get(id)
    const volume = cellVolume(w, id)
    const area = p.fitting === 'valve' ? 1 - p.opening * 0.2 : 1
    let total = 0,
      wet = 0
    const part = (body: ThermalStock, fraction: number) => {
      wet += fraction
      if (!(fraction > 0)) return
      const q = filmHeat(p.temp - body.temp, cap, body, k * fraction * area, dt)
      p.temp -= q / cap
      body.temp += q / body.capacity
      total += q
    }
    if (dir === DOWN) {
      const floor = bed ?? cell?.layers[0]
      if (floor) part(floor, 1)
    } else if (dir === UP) {
      const ceiling = cell?.layers.at(-1) ?? bed
      if (ceiling && gasVolume(w, id) <= 1e-7) part(ceiling, 1)
    } else {
      if (bed) part(bed, bed.liters / volume)
      if (cell) for (const l of cell.layers) part(l, l.liters / volume)
    }
    if (wet < 1 && gasVolume(w, id) > 1e-7) {
      const air = readAir(g, id)
      const factor = (1 - wet) * area
      let conductivity = 0
      for (const key in air.fractions) conductivity += air.fractions[key]! * (FLUIDS[key]?.conductivity ?? 0)
      const q = Math.min(
        (4000 - air.temp) * air.capacity,
        contactHeat(
          p.temp - air.temp,
          cap,
          air.capacity,
          Math.min(k, 12 * ratio * Math.sqrt(conductivity / 0.026)) * factor,
          dt,
        ),
      )
      if (Math.abs(q) > 1e-8) {
        p.temp -= q / cap
        storeAir(g, id, air.amountSL, air.fractions, air.temp + q / air.capacity)
        air.temp += q / air.capacity
        air.pressure = (air.pressure * (air.temp + 273.15)) / (air.temp + 273.15 - q / air.capacity)
        total += q
      }
      const before = p.temp
      condense(g, air, p, cap, p.temp, factor * ratio * 0.06, dt)
      total += (before - p.temp) * cap
    }
    return total
  }
  contact(other, opposite[p.dir])
  p.heat = contact(p.cell, p.dir) / dt
  if (p.fitting === 'heat')
    p.message = !p.opening
      ? '热桥已断开'
      : !coupled
        ? '未接触热源或导热管'
        : Math.abs(p.heat) < 1
          ? '等待温差'
          : p.heat > 0
            ? '向内传热'
            : '向外传热'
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
        let low = bed?.liters ?? 0
        for (const a of layers) {
          let base = s.deposits.get(next)?.liters ?? 0
          for (const b of right.layers) {
            const overlap = Math.min(low + a.liters, base + b.liters) - Math.max(low, base)
            if (overlap > 0) exchange(a, b, (open * 0.08 * overlap) / Math.min(a.liters, b.liters), dt)
            base += b.liters
          }
          low += a.liters
        }
      }
    }
  }
}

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
  for (const p of surfaces(s).faces) {
    if (p.fitting === 'wall' && p.temp === AMBIENT_TEMP && idle(p.cell) && idle(adjacent(s, p.cell, p.dir))) {
      p.heat = 0
      continue
    }
    wall(g, p, dt)
  }
  convection(g, dt)
  for (const id of new Set([...detailedCells(s, false), ...s.deposits.keys()])) {
    dissolveSolids(g, id)
    exchangeSolids(g, id, dt)
    phaseContact(g, id, dt)
  }
  for (const id of surfaceContacts(s)) phaseContact(g, id, dt)
}
