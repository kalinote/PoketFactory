import type { GameState } from '@/core/types/game'
import type { Face, Panel } from '@/core/types/space'
import { isPortClosed } from '@/buildings/masks'
import { AMBIENT_TEMP } from '@/data/balance'
import { plates } from '@/data/structure'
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
import { aperture, boundary, roomOpening } from '@/world/space/links'
import { readAir, storeAir } from '../environment/air'
import { createThermalNodes } from '../thermal/nodes'
import { contactHeat } from '../thermal/physics'
import { condense, phaseContact, waterCp } from './phase'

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
  const mat = plates[p.material]
  const cap = mat.capacity * p.thickness
  const k = mat.conductance / p.thickness
  const other = adjacent(s, p.cell, p.dir)
  let coupled = 0
  const contact = (id: number, dir: Face) => {
    if (id < 0 || solid(w, id)) {
      // Unmodelled bedrock beyond the plate is a metered thermal boundary.
      const q = contactHeat(p.temp - AMBIENT_TEMP, cap, 2200, Math.min(4, k), dt)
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
    const water = s.water.get(id)
    const wet = !water
      ? 0
      : dir === DOWN
        ? 1
        : dir === UP
          ? Number(water.liters >= cellVolume(w, id) - 1e-7)
          : water.liters / cellVolume(w, id)
    const area = p.fitting === 'valve' ? 1 - p.opening * 0.2 : 1
    let total = 0
    if (water && wet > 0) {
      const c = water.liters * waterCp
      const q = contactHeat(p.temp - water.temp, cap, c, k * wet * area, dt)
      p.temp -= q / cap
      water.temp += q / c
      total += q
    }
    if (wet < 1 && gasVolume(w, id) > 1e-7) {
      const air = readAir(g, id)
      const factor = (1 - wet) * area
      const q = contactHeat(p.temp - air.temp, cap, air.capacity, Math.min(k, 12) * factor, dt)
      if (Math.abs(q) > 1e-8) {
        p.temp -= q / cap
        storeAir(g, id, air.amountSL, air.fractions, air.temp + q / air.capacity)
        air.temp += q / air.capacity
        air.pressure = (air.pressure * (air.temp + 273.15)) / (air.temp + 273.15 - q / air.capacity)
        total += q
      }
      const before = p.temp
      condense(g, air, p, cap, p.temp, factor * 0.06, dt)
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

function convection(g: GameState, dt: number) {
  const w = g.world,
    s = w.space
  for (const [id, a] of s.water) {
    for (const dir of [UP, 1, 2] as const) {
      const next = adjacent(s, id, dir)
      const b = s.water.get(next)
      if (!b || Math.abs(a.temp - b.temp) < 1e-9) continue
      if (dir === UP && gasVolume(w, id) > 1e-7) continue
      const open = aperture(panelAt(s, id, dir)) * roomOpening(w, id, next, dir)
      if (!open) continue
      const ac = a.liters * waterCp,
        bc = b.liters * waterCp
      const mixing = dir === UP && a.temp > b.temp ? 0.8 : 0.08
      const q = contactHeat(a.temp - b.temp, ac, bc, open * mixing * Math.min(ac, bc), dt)
      a.temp -= q / ac
      b.temp += q / bc
    }
  }
}

export function stepSpatialHeat(g: GameState, dt: number) {
  if (!(dt > 0)) return
  const s = g.world.space
  s.phaseRates.clear()
  // Deterministic contact order, also after importing or editing in reverse.
  const idle = (id: number) => {
    if (id < 0) return true
    if (s.water.has(id)) return false
    const gas = g.world.media.get(id)
    const local = gas ?? boundary(g.world, id)
    return local.tempC === AMBIENT_TEMP && !local.fractions.steam
  }
  for (const p of surfaces(s).faces) {
    if (p.fitting === 'wall' && p.temp === AMBIENT_TEMP && idle(p.cell) && idle(adjacent(s, p.cell, p.dir))) {
      p.heat = 0
      continue
    }
    wall(g, p, dt)
  }
  convection(g, dt)
  for (const id of s.water.keys()) phaseContact(g, id, dt)
}
