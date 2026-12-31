// Optional diagnostic of the visits actually omitted by the spatial pass.
// It observes a completed classification, never supplying inputs to it.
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
export class WakeLog {
  events: Visit[] = []
  private last?: Flags
  private step = 0
  private revision?: number
  private gate?: number
  private action = ''
  begin(n: number, commands: Command[]) {
    this.step = n
    this.action = commands
      .filter((c) => c.step === n)
      .map((c) => c.action.op)
      .join('+')
  }
  record(s: Space, rest: Flags | undefined, ids: number[]) {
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
