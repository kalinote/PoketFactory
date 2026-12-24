import { test, expect } from 'vitest'
import { createGame } from '@/core/state'
import { setupStarterFactory } from '@/world/starter'
import { COLS, ROWS } from '@/data/balance'
import { cellId, siteOf, solid, buildingAt, heightOf } from '@/world/space/geometry'
import { prepareOrder } from '@/world/routing/order'
import { RoutePlan } from '@/world/plan'
import { unsupported } from '@/world/space/support'
import { wallReading } from '@/simulation/thermal/immersion'
import { checkpoint } from './experiment'

// Scan each underwater layer independently. A deeper column can be
// skipped only inside a gap bounded by two real shelves on that layer.
function pipeDepth(beds: number[], i: number) {
  for (let depth = 1; depth < beds[i]!; depth++) {
    let left = i,
      right = i
    while (beds[left]! > depth) left--
    while (beds[right]! > depth) right++
    if (beds[left] === depth && beds[right] === depth && right - left <= 4) return depth
  }
  return beds[i]!
}

test('ZR-7 普通开局的天然河流，沿河床贴底与水上跨越均保持河水库存', async () => {
  // Select real transects across shallow banks and the deepest channel.
  // This also covers a bed with just one voxel between two steep banks.
  const errors: string[] = []
  let maxDepth = 0,
    cases = 0,
    commits = 0
  for (const seed of ['F-2026', 'COAST', 'TIDAL', 'PEAK', 'OLIVINE', 'RIVER-5', 'F-1212', 'BEND']) {
    const g = createGame({ random: () => 0.5 })
    setupStarterFactory(g, seed, undefined, true)
    const w = g.world,
      s = w.space,
      h = s.hydrology!
    const source = h.boundaries.find((b) => b.kind === 'headwater')!
    const vertical = [0, ROWS - 1].includes(siteOf(source.xy).y)
    const width = vertical ? COLS : ROWS,
      len = vertical ? ROWS : COLS
    const spans: number[][] = []
    for (let t = 1; t < len - 1; t++) {
      const line = Array.from({ length: width }, (_, k) => (vertical ? cellId(k, t, 0) : cellId(t, k, 0)))
      const coords = line.flatMap((c, i) => (h.channel.has(c) ? [i] : []))
      if (!coords.length) continue
      const a = coords[0]! - 1,
        b = coords.at(-1)! + 1
      if (a < 0 || b >= width) continue
      if ([line[a]!, line[b]!].some((c) => solid(w, c) || buildingAt(w, c) || h.beds.has(c))) continue
      spans.push(line.slice(a, b + 1))
    }
    const depth = (span: number[]) => Math.max(...span.map((c) => h.beds.get(c) ?? 0))
    spans.sort((a, b) => depth(b) - depth(a))
    expect(spans.length).toBeGreaterThan(3)
    maxDepth = Math.max(maxDepth, depth(spans[0]!))
    for (const span of [spans[0]!, spans[Math.floor(spans.length / 2)]!, spans.at(-1)!]) {
      const path = span.map(siteOf)
      for (const tool of ['pipe', 'hp_pipe', 'insulated_pipe', 'heat_pipe'] as const) {
        for (const mode of ['bed', 'auto'] as const) {
          const p = prepareOrder(g, path, tool, mode, 0)
          const q = prepareOrder(g, path.slice().reverse(), tool, mode, 0)
          cases += 2
          if (p.error || q.error) {
            errors.push([seed, tool, mode, p.error, q.error, span.map((c) => h.beds.get(c) || 0)].join(' '))
            continue
          }
          expect(q.ids.reverse()).toEqual(p.ids)
          expect(p.cost).toBe(q.cost)
          if (mode === 'bed') {
            expect(p.posts.size).toBe(0)
            const beds = span.map((c) => h.beds.get(c) ?? 0)
            const placed = p.ids.map(siteOf)
            for (const [i, { x, y }] of path.entries()) {
              const levels = placed.filter((v) => v.x === x && v.y === y).map((v) => v.z)
              expect(Math.min(...levels)).toBe(0 - pipeDepth(beds, i))
            }
          } else expect(p.ids.every((id) => heightOf(id) === 0)).toBe(true)
        }
      }
    }
    expect(errors).toEqual([])
    const span = spans[0]!
    const stock = () => [...s.liquids.values()].reduce((v, r) => v + r.liters, 0)
    const before = stock()
    for (const mode of ['bed', 'auto'] as const) {
      const plan = new RoutePlan(g, 'pipe', mode)
      plan.add(siteOf(span[0]!), siteOf(span.at(-1)!))
      expect(plan.reason(g)).toBe('')
      const undo = plan.commitWithUndo(g)
      expect(undo).toBeTypeOf('function')
      expect(stock()).toBe(before)
      expect(unsupported(w)).toBeNull()
      if (mode === 'bed') expect(plan.order!.ids.some((id) => wallReading(w, id).wet > 0.99)).toBe(true)
      else expect(plan.order!.ids.every((id) => wallReading(w, id).wet === 0)).toBe(true)
      if (commits < 2)
        for (const copy of await checkpoint(g)) {
          expect(copy.world.space.posts).toEqual(s.posts)
          expect(copy.world.space.joints).toEqual(s.joints)
          expect(unsupported(copy.world)).toBeNull()
        }
      expect(undo!()).toBe(true)
      expect(stock()).toBe(before)
      commits++
    }
  }
  expect(cases).toBe(384)
  expect(commits).toBe(16)
  expect(maxDepth).toBeGreaterThanOrEqual(5)
  if (process.env.Z_METRICS)
    console.info(
      '河道',
      JSON.stringify({ cases, commits, maxDepth, failures: errors.length, examples: errors.slice(0, 3) }),
    )
  expect(errors).toEqual([])
}, 300000)
