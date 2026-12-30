import type { GameState } from '@/core/types/game'
import type { Panel } from '@/core/types/space'
import { crossing } from './process'
import { mesh, permeability } from '@/data/interfaces'
import { FLUIDS } from '@/data/fluids'
import { areaFactor, SIDE_M2 } from '@/data/scale'
import { adjacent, cellVolume, depositAt, DOWN, liquidAt, opposite, UP } from '@/world/space/geometry'
import { aperture, clearFace, openBand, roomOpening, slot } from '@/world/space/links'
import { surfaces } from '@/world/space/sections'
import { airStock, exhaustRoom, readAir, setAirStock, storeAir } from '../environment/air'
import { addAmounts } from '../fluid/liquids'
import { facePressure, surface } from './liquid'
import { headspace } from './phase'

// Only the part dry on the supply side and submerged on the other side
// can form bubbles. The dry/dry part belongs to the ordinary air solver.
export function disperse(g: GameState, dt: number) {
  const w = g.world,
    s = w.space
  const requests: { p: Panel; source: number; target: number; cell: number; area: number; n: number }[] = []
  const demand = new Map<number, number>(),
    reserved = new Map<number, number>()
  for (const p of surfaces(s).vents) {
    const spec = mesh(p)
    if (!spec?.disperse) continue
    p.bubbleRate = p.bubbleArea = 0
    const other = adjacent(s, p.cell, p.dir)
    const pass = roomOpening(w, p.cell, other, p.dir)
    if (other < 0 || !pass || !aperture(p)) continue
    const depth = (id: number) => (depositAt(s, id) + liquidAt(s, id)) / cellVolume(w, id)
    const forward = p.dir === UP || (p.dir !== DOWN && depth(p.cell) < depth(other))
    const source = forward ? p.cell : other,
      cell = forward ? other : p.cell
    const layer = s.liquids.get(cell)?.layers.at(-1)
    if (!layer) continue
    const target = headspace(g, cell)
    if (target < 0 || target === source) continue
    const low = Math.max(slot(p).lo, depth(source), depositAt(s, cell) / cellVolume(w, cell))
    const high = depth(cell)
    const vertical = p.dir >= UP
    const open = vertical ? aperture(p) * clearFace(w, p.cell, p.dir, other, p) : openBand(p, low, high)
    if (!open) continue
    if (spec.raised && high <= p.height) continue
    const h = vertical
      ? spec.raised
        ? p.height
        : 0
      : p.span
        ? (low + Math.min(slot(p).hi, high)) / 2
        : p.height
    const dir = forward ? opposite[p.dir] : p.dir
    const a = readAir(g, source),
      b = readAir(g, target)
    if (!a.capacity || !a.volumeL || !b.volumeL) continue
    const dp = a.pressure - (spec.raised ? surface(g, cell, h).head : facePressure(g, cell, dir, h))
    if (dp <= 0) continue
    let mu = 0
    for (const k in a.fractions) mu += a.fractions[k]! * FLUIDS[k]!.viscosity
    const ratio = pass * open * areaFactor(s, p.dir) * permeability(p, mu, a.density / 1000)
    const limit = exhaustRoom(b, a.temp, a.capacity / a.amountSL, b.pressure + dp * 0.5)
    const n = Math.min(limit, dt * ratio * 700 * Math.sqrt(dp / Math.max(0.001, a.density)))
    if (n <= 0) continue
    // Interfacial area of spherical bubbles = 6 V/d. A steady hold-up
    // uses actual volumetric rate times the rise time, never a height bonus.
    const diameter = Math.max(0.001, spec.pore * 2e-6)
    const speed = Math.sqrt(9.81 * diameter) / Math.sqrt(Math.max(0.1, layer.viscosity))
    const travel = Math.max(0, Math.min(layer.liters / cellVolume(w, cell), high - h))
    const area = (6 * (a.volumeL / a.amountSL) * travel) / (1000 * diameter * speed)
    requests.push({ p, source, cell, target, area, n })
    demand.set(source, (demand.get(source) ?? 0) + n)
    reserved.set(target, (reserved.get(target) ?? 0) + n / limit)
  }
  if (!requests.length) return
  const extra = new Map<number, number>()
  const air = new Map<number, ReturnType<typeof readAir>>()
  const sample = (id: number) => {
    const old = air.get(id)
    if (old) return old
    const a = readAir(g, id)
    air.set(id, a)
    return a
  }
  const sent = new Map<number, number>()
  const accepted = requests.map((r) => {
    const a = sample(r.source)
    const n = r.n * Math.min(1, (a.amountSL * 0.5) / demand.get(r.source)!, 1 / reserved.get(r.target)!)
    sent.set(r.source, (sent.get(r.source) ?? 0) + n)
    return { ...r, n }
  })
  for (const [id, n] of sent) {
    const a = sample(id)
    storeAir(g, id, a.amountSL - n, a.fractions, a.temp)
  }
  for (const { p, source, target, cell, area, n } of accepted) {
    const a = sample(source),
      b = readAir(g, target)
    const stock = airStock(b),
      c = (a.capacity * n) / a.amountSL
    addAmounts(stock, a.fractions, n)
    setAirStock(g, target, stock, (b.temp * b.capacity + a.temp * c) / (b.capacity + c))
    if (s.process || s.projects?.length) crossing(s, p, a.fractions, source === p.cell ? n : -n, true)
    p.bubbleRate = ((source === p.cell ? 1 : -1) * n) / dt
    p.bubbleArea = (area * n) / dt
    extra.set(cell, (extra.get(cell) ?? 0) + p.bubbleArea / SIDE_M2)
  }
  return extra
}
