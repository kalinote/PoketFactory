import type { Face, Panel } from '@/core/types/space'
import type { GameState, WorldState } from '@/core/types/game'
import { DIRECTIONS } from '@/core/directions'
import { AREA } from '@/data/atmosphere'
import { P_ATM_BAR } from '@/data/balance'
import {
  adjacent,
  cellVolume,
  siteOf,
  DOWN,
  FACES,
  faceKey,
  gasVolume,
  heightOf,
  lakeCell,
  opposite,
  panelAt,
  solid,
  UP,
  waterAt,
} from '@/world/space/geometry'
import { surfaces } from '@/world/space/sections'
import { aperture, gasLink, roomOpening, submerged } from '@/world/space/links'
import { takeWater } from '@/world/space/edit'
import { airStock, readAir, scaleMixture, setAirStock, storeAir } from '../environment/air'
import { mixedTemperature } from '../thermal/physics'

// One height interval of water, in bar. Both free pools and sealed pipes
// use the same head, independent of how a level is drawn by the camera.
export const HEAD_BAR = 0.0981
const EPS = 1e-8
const gasDirs = [4, 0, 1, 2, 3, 5] as const

export function surface(game: GameState, base: number) {
  const w = game.world,
    s = w.space
  let id = base,
    depth = 0,
    source = base
  for (;;) {
    const cap = cellVolume(w, id)
    const n = waterAt(s, id)
    if (n > EPS) source = id
    depth += n / cap
    if (n < cap - EPS) break
    const next = adjacent(s, id, UP)
    if (next < 0 || solid(w, next) || panelAt(s, id, UP) || !roomOpening(w, id, next, UP)) break
    id = next
  }
  const air = readAir(game, id)
  const pressure = air.volumeL > EPS ? air.pressure : P_ATM_BAR
  return { source, id, pressure, depth, head: pressure + depth * HEAD_BAR }
}

/** Pressure at the actual aperture. An exposed port sees gas. A wet port
 * sees the connected headspace plus only the water lying above the hole. */
export function facePressure(g: GameState, id: number, dir: Face, height: number) {
  if (!submerged(g.world, id, dir, height)) return readAir(g, id).pressure
  const level = dir === UP ? 1 : dir === DOWN ? 0 : height
  return surface(g, id).head - level * HEAD_BAR
}

function moveGas(g: GameState, from: number, to: number, liters: number) {
  const a = readAir(g, from)
  if (!a.amountSL || !a.volumeL) return
  const b = readAir(g, to)
  if (b.volumeL <= EPS) return
  const n = liters >= a.volumeL - EPS ? a.amountSL : (a.amountSL * liters) / a.volumeL
  const add = scaleMixture(a.fractions, n)
  const stock = airStock(b)
  const temp = mixedTemperature(b.temp, stock, a.temp, add, 1)
  for (const k in add) stock[k] = (stock[k] ?? 0) + (add[k] ?? 0)
  setAirStock(g, to, stock, temp)
  storeAir(g, from, Math.max(0, a.amountSL - n), a.fractions, a.temp)
}

// Follow the return path above a submerged horizontal passage. Moving a
// column by dV opens dV of headspace upstream. Displace that much ambient
// gas back through exposed faces, never across an intervening wall or water seal.
function counterflow(g: GameState, from: number, to: number, n: number) {
  const w = g.world,
    s = w.space
  if (from < 0 || to < 0) return false
  const af = siteOf(from),
    bt = siteOf(to)
  const d = bt.x > af.x ? 1 : bt.x < af.x ? 3 : bt.y > af.y ? 2 : 0
  const left = [from],
    right = [to]
  let a = from,
    b = to
  while (a >= 0 && b >= 0) {
    const az = heightOf(a),
      bz = heightOf(b)
    if (az === bz && gasLink(w, a, d, b) > 0 && !panelAt(s, a, d)) {
      const path = [...left, ...right.reverse()]
      for (let i = 1; i < path.length; i++) moveGas(g, path[i]!, path[i - 1]!, n)
      return true
    }
    if (az <= bz) {
      if (panelAt(s, a, UP) || !gasLink(w, a, UP)) return false
      a = adjacent(s, a, UP)
      left.push(a)
    }
    if (az >= bz) {
      if (panelAt(s, b, UP) || !gasLink(w, b, UP)) return false
      b = adjacent(s, b, UP)
      right.push(b)
    }
  }
  return false
}

function openSpace(w: WorldState, id: number) {
  for (const d of gasDirs) {
    const other = adjacent(w.space, id, d)
    if (other >= 0 && !panelAt(w.space, id, d) && gasLink(w, id, d, other) > 0) return other
  }
  return -1
}

// The displaced air can leave by an open face, or compress in the same
// cell. A real liquid seal is never crossed by this local displacement.
export function receiveWater(
  game: GameState,
  id: number,
  liters: number,
  temp: number,
  maxAbs: number,
  returnTo = -1,
) {
  const w = game.world,
    s = w.space
  if (id < 0 || !(liters > 0) || solid(w, id) || !Number.isFinite(temp)) return 0
  const air = readAir(game, id)
  let amount = Math.min(liters, air.volumeL)
  if (!(amount > 0)) return 0
  if (air.amountSL > 0) {
    const routed = returnTo >= 0 && heightOf(returnTo) !== heightOf(id) && returnTo % AREA === id % AREA
    const through = returnTo >= 0 && !routed && counterflow(game, returnTo, id, amount)
    const outlet = through ? -1 : routed ? returnTo : openSpace(w, id)
    if (outlet >= 0) moveGas(game, id, outlet, amount)
    else if (!through) {
      // Isothermal compression: p0 V0 = p1 V1. Leave a real gas pocket.
      amount = Math.min(
        amount,
        air.volumeL - Math.max(EPS * 10, (air.volumeL * air.pressure) / Math.max(EPS, maxAbs)),
      )
      if (!(amount > 0)) return 0
    }
  }
  const current = readAir(game, id)
  storeAir(game, id, current.amountSL, current.fractions, current.temp)
  const liquid = s.water.get(id)
  const before = liquid?.liters ?? 0
  s.water.set(id, {
    liters: before + amount,
    temp: (before * (liquid?.temp ?? 0) + temp * amount) / (before + amount),
  })
  return amount
}

/** A finite feed at a specified absolute pressure. Bottom feeds must exert
 * at least the column pressure. Paused sandbox pouring uses this path too. */
export function injectWater(game: GameState, id: number, liters: number, temp: number, absolute: number) {
  const w = game.world
  if (solid(w, id)) return 0
  const column = surface(game, id)
  if (column.head >= absolute) return 0
  const amount = receiveWater(game, column.id, liters, temp, absolute - column.depth * HEAD_BAR)
  if (amount > 0) w.space.ledger.pipeIn += amount
  return amount
}

interface Flow {
  dir: Face
  from: number
  to: number
  amount: number
  maxAbs: number
  counter: boolean
  temp: number
  panel?: Panel
  sign: number
}
function distribute(game: GameState, flows: Flow[], dt: number) {
  const w = game.world,
    s = w.space
  const outgoing = new Map<number, number>(),
    incoming = new Map<number, number>()
  for (const f of flows) {
    if (f.from >= 0) outgoing.set(f.from, (outgoing.get(f.from) ?? 0) + f.amount)
    if (f.to >= 0) incoming.set(f.to, (incoming.get(f.to) ?? 0) + f.amount)
  }
  const outScale = new Map<number, number>(),
    inScale = new Map<number, number>()
  for (const [id, sum] of outgoing) outScale.set(id, Math.min(1, waterAt(s, id) / sum))
  for (const [id, sum] of incoming) inScale.set(id, Math.min(1, gasVolume(w, id) / sum))
  // Debit every donor before crediting any recipient. New arrivals
  // cannot change the temperature of an outgoing parcel in the same pass.
  for (const f of flows) {
    const wanted = f.amount * Math.min(outScale.get(f.from) ?? 1, inScale.get(f.to) ?? 1)
    f.amount = f.from < 0 ? wanted : takeWater(game, f.from, wanted)
  }
  for (const f of flows) {
    const n = f.amount
    if (!n) continue
    const moved = f.to < 0 ? n : receiveWater(game, f.to, n, f.temp, f.maxAbs, f.counter ? f.from : -1)
    if (f.from < 0) s.ledger.lakeIn += moved
    else if (moved < n) {
      // A full gas pocket can prevent a nominally available liquid flow.
      const prev = s.water.get(f.from)
      const left = prev?.liters ?? 0
      const returned = n - moved
      s.water.set(f.from, {
        liters: left + returned,
        temp: ((prev?.temp ?? 0) * left + f.temp * returned) / (left + returned),
      })
    }
    if (f.to < 0) s.ledger.lakeOut += moved
    if (f.panel) {
      f.panel.rate = (f.sign * moved) / dt
      f.panel.medium = 'liquid'
      f.panel.steamRate = 0
      f.panel.message = !moved ? '水位平衡' : f.sign > 0 ? '向外排水' : '向内进水'
    }
    if (moved > EPS) {
      for (const id of [f.from, f.to]) {
        if (id >= 0 && moved / dt > (s.currents.get(id)?.rate ?? 0))
          s.currents.set(id, { dir: f.dir, rate: moved / dt })
      }
      if (f.from >= 0) s.flows.set(f.from, (s.flows.get(f.from) ?? 0) - moved / dt)
      if (f.to >= 0) s.flows.set(f.to, (s.flows.get(f.to) ?? 0) + moved / dt)
    }
  }
}

function fall(g: GameState, dt: number) {
  const w = g.world,
    s = w.space
  const requests: Flow[] = []
  for (const [id, water] of s.water) {
    const below = adjacent(s, id, DOWN)
    if (below < 0 || solid(w, below) || !roomOpening(w, id, below, DOWN)) continue
    const panel = panelAt(s, id, DOWN)
    const open = aperture(panel)
    const room = gasVolume(w, below)
    if (!open || room <= EPS) continue
    const p = surface(g, id).head + HEAD_BAR
    const limit = Math.max(0, Math.min(1, (p - readAir(g, below).pressure) / HEAD_BAR))
    if (!limit) continue
    requests.push({
      dir: DOWN,
      from: id,
      to: below,
      amount: Math.min(water.liters, room, dt * 3 * open * limit * cellVolume(w, id)),
      temp: water.temp,
      maxAbs: p,
      // Water can fall alongside returning gas in an open shaft.
      // A flooded valve has no separate gas passage.
      counter: !panel,
      panel,
      sign: id === panel?.cell ? 1 : -1,
    })
  }
  distribute(g, requests, dt)
}

// Pressure waves travel faster than the 5 Hz ambient mixing clock. At a
// moving surface, relax excess pressure across adjacent unobstructed faces.
// Advect actual parcels (including sensible heat), never average inventories
// across a valve. A newly exposed sliver of gas limits its own exchange.
function relaxSurface(g: GameState, dt: number) {
  const w = g.world,
    s = w.space
  const ids = new Set<number>()
  for (const id of s.water.keys()) {
    if (waterAt(s, id) < cellVolume(w, id) - EPS) ids.add(id)
    const up = adjacent(s, id, UP)
    if (up >= 0 && gasVolume(w, up) > EPS && !panelAt(s, id, UP)) ids.add(up)
  }
  const speed = 1 - Math.exp(-dt * 60)
  for (const id of ids) {
    for (const dir of FACES) {
      const other = adjacent(s, id, dir)
      if (other < 0 || (other < id && ids.has(other)) || panelAt(s, id, dir)) continue
      const pass = gasLink(w, id, dir, other)
      if (!pass) continue
      const a = readAir(g, id),
        b = readAir(g, other)
      const dp = a.pressure - b.pressure
      if (Math.abs(dp) < 1e-5) continue
      const src = dp > 0 ? a : b,
        dst = dp > 0 ? b : a
      // A nearly covered cell must follow the pressure of its open
      // headspace before the next hydraulic solve. A delayed response here
      // would amplify tiny changes each time the surface crosses a voxel.
      const damping =
        dir >= UP && Math.min(a.volumeL, b.volumeL) < 0.1 * Math.max(a.volumeL, b.volumeL) ? 1 : speed
      moveGas(
        g,
        src.id,
        dst.id,
        (((pass * damping * Math.abs(dp)) / src.pressure) * src.volumeL * dst.volumeL) /
          (src.volumeL + dst.volumeL),
      )
    }
  }
}
function levelWater(g: GameState, dt: number) {
  const w = g.world,
    s = w.space,
    requests: Flow[] = []
  const heads = new Map<number, ReturnType<typeof surface>>()
  function head(id: number) {
    let info = heads.get(id)
    if (!info) {
      info = surface(g, id)
      heads.set(id, info)
    }
    return info
  }
  const done = new Set<number>()
  function link(id: number, d: Face) {
    const other = adjacent(s, id, d)
    const lake = other >= 0 && lakeCell(w, other)
    if (other < 0 || (!lake && solid(w, other))) return
    const key = faceKey(s, id, d)
    if (done.has(key)) return
    done.add(key)
    const panel = s.panels.get(key)
    const open = aperture(panel) * roomOpening(w, id, other, d)
    if (!open) return
    const a = head(id)
    const b = lake
      ? { source: -1, id: -1, pressure: P_ATM_BAR, depth: 1, head: P_ATM_BAR + HEAD_BAR }
      : head(other)
    const diff = a.head - b.head
    if (Math.abs(diff) < 1e-8) return
    const src = diff > 0 ? a : b,
      dst = diff > 0 ? b : a
    const from = diff > 0 ? id : other
    const threshold = panel?.height ?? 0
    if (src.depth <= threshold) return
    const n = src.source === -1 ? Infinity : waterAt(s, src.source)
    const cap = cellVolume(w, id)
    const wet = src.depth - threshold
    // A thin film stays put on a dry horizontal surface. Without a
    // wetting threshold a single drop spreads to every flat tile forever.
    // The retained liquid remains in the cell, transferable by gravity,
    // a pump or an already connected body of water.
    if (!lake && dst.depth <= EPS && wet < 1e-4 && !panel) return
    // Bound by the exposed liquid and the pressure difference. Multiple
    // contacts along a deep column share one effective cross section.
    const available = Math.min(wet, Math.abs(diff) / HEAD_BAR)
    const scale = Math.max(1, Math.ceil(Math.max(a.depth, b.depth)))
    const amount = Math.min(n, (cap * available * Math.min(0.115, dt * 1.6) * open) / scale)
    if (!(amount > EPS)) return
    const counter = !lake
    requests.push({
      dir: diff > 0 ? d : opposite[d],
      from: src.source,
      to: dst.id,
      amount,
      maxAbs: src.head - dst.depth * HEAD_BAR,
      counter,
      temp: s.water.get(src.source)?.temp ?? 20,
      panel,
      sign: panel?.cell === from ? 1 : -1,
    })
  }
  for (const id of s.water.keys()) for (const d of DIRECTIONS) link(id, d)
  for (const id of s.changed)
    if (heightOf(id) === -1 && !solid(w, id) && !s.water.has(id)) {
      for (const d of DIRECTIONS) if (lakeCell(w, adjacent(s, id, d))) link(id, d)
    }
  distribute(g, requests, dt)
}

export function stepWater(game: GameState, dt: number) {
  const s = game.world.space
  s.flows.clear()
  s.currents.clear()
  if (!(dt > 0)) return
  // Water moves at the simulation rate. The slower air pass must not
  // overwrite a wet aperture's reading or change L/s into SL/s.
  for (const p of surfaces(s).vents) {
    const other = adjacent(s, p.cell, p.dir)
    const wet =
      submerged(game.world, p.cell, p.dir, p.height) ||
      (other >= 0 && (lakeCell(game.world, other) || submerged(game.world, other, opposite[p.dir], p.height)))
    if (wet || p.medium === 'liquid' || !p.opening) {
      p.rate = 0
      p.medium = wet ? 'liquid' : 'gas'
      p.steamRate = 0
      p.message = !p.opening ? '已关闭' : wet ? '水位平衡' : '等待换气'
    }
  }
  if (!s.water.size && !s.changed.size) return
  const steps = Math.ceil(dt * 15)
  for (let i = 0; i < steps; i++) {
    fall(game, dt / steps)
    relaxSurface(game, dt / steps)
    levelWater(game, dt / steps)
  }
}
