// Optional diagnostic of the visits actually omitted by the spatial pass.
// It observes a completed classification, never supplying inputs to it.
import { isDeepStrictEqual } from 'node:util'
import { identical } from './compare.ts'
import type { Space } from '@/core/types/space'
import type { Command } from './scenarios'
type Pass = 'floor' | 'gas' | 'still'
type Visit = {
  step: number
  pass: Pass
  id: number
  state: 'asleep' | 'awake'
  source: string
  visits: number
}
type Flags = Record<Pass, Set<number>>
const reasons = {
  floor: 'sealed floor',
  gas: 'sealed equal pressure',
  still: 'stationary heads (diffusion scheduled separately)',
}
type Side = 'a' | 'b'
type Request = { from: number; to: number; dir: number; amount: number }
function counters() {
  return { floor: 0, gas: 0, still: 0, proposals: 0 }
}

export class WakeLog {
  counts = {
    a: counters(),
    b: counters(),
    checkedSteps: 0,
    faces: 0,
    duplicates: 0,
    missed: 0,
    unchangedRegions: 0,
    revisitedCells: 0,
  }
  private faces = new Set<number>()
  private previous = new Map<number, unknown>()
  private requests: Record<Side, number[][]> = { a: [], b: [] }
  visit(side: Side, pass: Pass, ids: number[]) {
    if (this.step) this.counts[side][pass] += ids.length
    return ids
  }
  face(key: number) {
    if (!this.step) return
    if (this.faces.has(key)) {
      this.counts.duplicates++
      throw Error('step ' + this.step + ' / duplicate lateral face ' + key)
    }
    this.faces.add(key)
    this.counts.faces++
  }
  propose(side: Side, values: Request[]) {
    if (!this.step) return
    this.counts[side].proposals += values.length
    for (const { from, to, dir, amount } of values) this.requests[side].push([from, to, dir, amount])
  }
  end() {
    const { a, b } = this.requests
    this.counts.missed += Math.max(0, a.length - b.length)
    identical(a, b, this.step, 'scheduled liquid transfers')
    this.counts.checkedSteps++
  }
  // Only a diagnostic of repeated work. Unchanged liquids do not imply
  // that an open boundary, gas pressure, or phase rule can safely sleep.
  repeated(s: Space, ids: number[], region: (id: number) => number) {
    if (!this.step) return
    const groups = new Map<number, unknown[]>()
    for (const id of ids) {
      const key = region(id)
      let list = groups.get(key)
      if (!list) groups.set(key, (list = []))
      list.push([id, s.liquids.get(id)])
    }
    for (const [k, values] of groups)
      if (isDeepStrictEqual(values, this.previous.get(k))) {
        this.counts.unchangedRegions++
        this.counts.revisitedCells += values.length
      }
    this.previous = structuredClone(groups)
  }
  events: Visit[] = []
  private last?: Flags
  private step = 0
  private revision?: number
  private gate?: number
  private action = ''
  begin(n: number, commands: Command[]) {
    this.faces.clear()
    this.requests.a.length = this.requests.b.length = 0
    this.step = n
    this.action = commands
      .filter((c) => c.step === n)
      .map((c) => c.action.op)
      .join('+')
  }
  record(s: Space, rest: Flags | undefined, ids: number[]) {
    if (!this.step) return
    const source =
      this.action ||
      (s.revision !== this.revision
        ? 'topology'
        : s.gateRevision !== this.gate
          ? 'opening'
          : 'live state / equilibrium')
    const next: Flags = { floor: new Set(rest?.floor), gas: new Set(rest?.gas), still: new Set(rest?.still) }
    const visits = ids.length
    for (const pass of ['floor', 'gas', 'still'] as const) {
      const old = this.last?.[pass]
      for (const id of old ?? [])
        if (!next[pass].has(id)) {
          this.events.push({ step: this.step, pass, id, state: 'awake', source, visits })
        }
      for (const id of next[pass])
        if (!old?.has(id)) {
          this.events.push({ step: this.step, pass, id, state: 'asleep', source: reasons[pass], visits })
        }
    }
    this.last = next
    this.revision = s.revision
    this.gate = s.gateRevision
  }
}
