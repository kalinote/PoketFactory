import { inserts } from '@/data/interfaces'
import { FLUIDS } from '@/data/fluids'
import { vaporRules } from '@/data/phase'
import type { WorldState } from '@/core/types/game'
import type { Face } from '@/core/types/space'
import { adjacent, cellVolume, DOWN, FACES, heightOf, lakeCell, panelAt, solid, liquidAt } from './geometry'
import { aperture, clearance, clearFace, roomOpening, slot } from './links'

/** Flood in order of increasing rim height. The first route to a mapped
 * shore or the outdoor boundary fixes the spill elevation. Count only
 * submerged portions, excluding the flat plain used to find the exit. */
export function basin(w: WorldState, start: number) {
  const s = w.space
  let base = start
  if (solid(w, base)) return null
  while (base >= 0) {
    const next = adjacent(s, base, DOWN)
    if (solid(w, next) || !aperture(panelAt(s, base, DOWN)) || !roomOpening(w, base, next, DOWN)) break
    base = next
  }
  const exits = new Map(
    s.hydrology?.boundaries.filter((b) => b.kind === 'outflow' && b.limit > 0).map((b) => [b.xy, b.level]),
  )
  type Rim = { from: number; to: number; dir: Face }
  const crossing = new Map<number, Rim>()
  const entry = new Map<number, number>()
  const pending = new Map<number, Set<number>>()
  function enqueue(id: number, rim: number, step?: Rim) {
    const old = entry.get(id)
    if (old !== undefined && old <= rim) return
    if (old !== undefined) pending.get(old)?.delete(id)
    entry.set(id, rim)
    if (step) {
      const old = crossing.get(step.from)
      const raised = rim > (entry.get(step.from) ?? -Infinity)
      // The first horizontal crossing of a new crest is the useful marker,
      // rather than the top of the upstream vertical column.
      crossing.set(id, !old || raised || (old.dir === 4 && step.dir < 4) ? step : old)
    }
    let bucket = pending.get(rim)
    if (!bucket) {
      bucket = new Set()
      pending.set(rim, bucket)
    }
    bucket.add(id)
  }
  function spill(height: number) {
    let capacity = 0
    const cells: number[] = []
    for (const [id, at] of entry) {
      if (at >= height) continue
      const part = Math.min(1, height - heightOf(id))
      if (part <= 0) continue
      capacity += cellVolume(w, id) * part
      cells.push(id)
    }
    return { height, cells, capacity, sill: crossing.get(-1) }
  }
  enqueue(base, heightOf(base))
  while (pending.size) {
    const rim = Math.min(...pending.keys())
    const bucket = pending.get(rim)!
    for (const id of bucket) {
      if (id < 0) return spill(rim)
      const z = heightOf(id)
      if (z === -1 && exits.size) {
        const lip = exits.get(adjacent(s, id, 4))
        if (lip !== undefined) enqueue(-1, Math.max(rim, lip), { from: id, to: -1, dir: 4 })
      }
      for (const d of FACES) {
        if (z === s.minZ && d === DOWN) continue
        const next = adjacent(s, id, d)
        const p = panelAt(s, id, d)
        if (!aperture(p) || !roomOpening(w, id, next, d) || !clearFace(w, id, d, next, p)) continue
        const edge = Math.max(rim, z + (d === 4 ? 1 : d < 4 ? (p ? slot(p).lo : 0) : 0))
        if (next < 0 || lakeCell(w, next)) {
          enqueue(-1, Math.max(edge, 0), { from: id, to: next, dir: d })
          continue
        }
        if (!solid(w, next)) enqueue(next, edge, { from: id, to: next, dir: d })
      }
    }
    pending.delete(rim)
  }
  return null
}

export type Fault = { id: number; dir: Face; reason: string }
// Use current signed flows, not accumulated totals. A bypass needs both
// an alternate gas contact and a dry path actually carrying gas.
export function processFault(w: WorldState): Fault | undefined {
  const s = w.space,
    m = s.process
  if (!m) return
  const boundary: { dir: Face; flux: number }[] = []
  let incoming = false
  for (const id of m.cells) {
    let contact = false,
      bypass: Face | undefined
    for (const dir of FACES) {
      const p = panelAt(s, id, dir)
      if (!p) continue
      const forward = p.cell === id
      const flow = (p.gasRate ?? 0) * (forward ? 1 : -1)
      const other = adjacent(s, id, dir)
      if (id === m.splitter) {
        if (flow < -1e-6 && m.cells.includes(other)) incoming = true
        if ((p.fitting === 'heat' || p.fitting === 'wall') && !m.cells.includes(other))
          boundary.push({ dir, flux: (forward ? p.heat : p.otherHeat) ?? 0 })
      }
      if (inserts[p.fitting]?.disperse && p.opening && m.cells.includes(other)) contact = true
      if (p.fitting === 'valve' && p.opening && flow > 1e-6 && m.cells.includes(other) && !liquidAt(s, other))
        bypass = dir
    }
    if (contact && bypass !== undefined) return { id, dir: bypass, reason: '气体绕行 · 关小旁路阀' }
  }
  if (incoming && (s.phaseRates.get(m.splitter) ?? 0) >= 0 && !boundary.some((b) => b.flux < -1e-6))
    return { id: m.splitter, dir: boundary[0]?.dir ?? 4, reason: '冷端未带走热量 · 接入冷源' }
  return undefined
}
export function faults(w: WorldState) {
  const s = w.space,
    list: Fault[] = []
  for (const p of s.panels.values()) {
    if (p.control?.locked) list.push({ id: p.cell, dir: p.dir, reason: '保护锁定 · 检查测点后复位' })
    else if (p.control && (!p.control.manual || p.control.logic) && (p.signalValue === null || !p.driveRatio))
      list.push({
        id: p.cell,
        dir: p.dir,
        reason:
          (p.fitting === 'heat' ? '热桥' : '闸门') +
          (p.signalValue === null ? '测点失效 · 重选测点' : '失电 · 检查同层输电端'),
      })
    if (p.fitting === 'heat' && !p.opening && !p.control)
      list.push({ id: p.cell, dir: p.dir, reason: '热路断开 · 检查导热开度' })
    if (p.fitting === 'wall' || !p.opening) continue
    const id = p.cell
    const alert = (reason: string) => list.push({ id, dir: p.dir, reason })
    if (p.clog === 1) alert('滤网堵塞 · 从下游反冲洗')
    else if (
      (inserts[p.fitting] ||
        p.fitting === 'inlet' ||
        p.fitting === 'outlet' ||
        p.fitting === 'tap' ||
        p.fitting === 'valve') &&
      !clearance(w, id, p.dir, p)
    )
      alert('固体封堵 · 加热或溶解')
    else if (p.fitting === 'outlet' && p.medium === 'liquid' && p.message?.includes('浸没'))
      alert('出料口浸没')
    else if (p.fitting === 'heat' && p.heat && p.heat > 100 && p.temp > 100 && !liquidAt(s, id))
      alert('热面缺液')
    else if (
      p.fitting === 'heat' &&
      liquidAt(s, id) &&
      p.heat !== undefined &&
      p.heat <= 0 &&
      p.message !== '未接触热源或导热管'
    )
      alert('未向内供热 · 检查热源和供电')
    else if (p.fitting === 'outlet' && p.medium === 'gas' && p.rate && p.rates) {
      const vapours = Object.entries(p.rates).filter(
        ([key, rate]) => rate > 0 && vaporRules.has(key) && FLUIDS[key]!.boilC >= 25,
      )
      const rate = vapours.reduce((n, [, v]) => n + v, 0)
      if (rate && rate < p.rate * 0.95) {
        const k = vapours[0]![0]
        const name = vapours.length > 1 ? '混合蒸气' : (FLUIDS[k]!.shortName ?? FLUIDS[k]!.name)
        alert(name + '夹带其他气体 · 检查排气通道')
      }
    } else if (
      !p.rate &&
      p.message &&
      /未接|堵塞|受阻|不足|过高|两侧需要|已满|检查水源|检查阀门|无料|浸没|露出|封堵|背压|失效|等级不同|面外请接/.test(
        p.message,
      )
    )
      alert(p.message)
  }
  const problem = processFault(w)
  if (problem) list.unshift(problem)
  return list
}
