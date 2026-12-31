// All comparisons pair runs by round number, even for the B/A rounds.
// Each sample is already one run's statistic. Never pool frames or steps
// from different machines, loads or rounds to meet a threshold.
export type Side = 'a' | 'b'
export type Series = Map<number, number>

export function median(samples: number[]) {
  if (!samples.length) return
  const ordered = [...samples].sort((a, b) => a - b)
  const mid = Math.floor(ordered.length / 2)
  return ordered.length % 2 ? ordered[mid]! : (ordered[mid - 1]! + ordered[mid]!) / 2
}

export function change(a: Series, b: Series, points = false) {
  const result: Series = new Map()
  for (const [i, value] of a) {
    const next = b.get(i)
    if (next === undefined || (!points && value <= 0)) continue
    result.set(i, points ? 100 * (next - value) : (100 * (next - value)) / value)
  }
  return result
}

export function assess(values: Series, limit: number, atLeast = false) {
  const samples = [...values.values()]
  const center = median(samples)
  const passes = (v: number) => (atLeast ? v >= limit : v <= limit)
  const passing = samples.filter(passes).length
  const complete = [0, 1, 2, 3, 4].every((i) => Number.isFinite(values.get(i))) && values.size === 5
  return {
    center,
    passing,
    verdict: !complete ? '缺测' : passes(center!) && passing >= 4 ? '通过' : '未达标',
  }
}

export function field(record: unknown, path: string): number | undefined {
  for (const k of path.split('.')) {
    if (!record || typeof record !== 'object' || !Object.hasOwn(record, k)) return
    record = (record as Record<string, unknown>)[k]
  }
  return typeof record === 'number' && Number.isFinite(record) ? record : undefined
}

// Packet timings are measured individually. For the main-thread budget
// sum every application between successive animation-frame callbacks.
// Keep a second series without idle frames so a small number of slow
// deliveries cannot disappear among frames with no new state.
export function applyByFrame(packets: { count: number; apply: number }[], ends: number[]) {
  const all: number[] = [],
    active: number[] = []
  let i = 0
  for (const end of ends) {
    if (!Number.isSafeInteger(end) || end < i || end > packets.length) throw Error('packet boundary')
    let ms = 0,
      painted = false
    for (; i < end; i++) {
      const entry = packets[i]!
      if (entry.count > 0) {
        if (!Number.isFinite(entry.apply) || entry.apply < 0) throw Error('invalid apply duration')
        ms += entry.apply
        painted = true
      }
    }
    all.push(ms)
    if (painted) active.push(ms)
  }
  if (ends.length && i !== packets.length) throw Error('incomplete packet history')
  return { all, active }
}

// Limits apply only to the corresponding experiment. For example, a GC
// sample taken with the allocation profiler enabled cannot qualify PERF-4.
export function limitFor(
  metric: string,
  scene: string,
  display: string,
  meta: { speed: number; frozen?: boolean; trial?: string; allocationSampling?: boolean },
) {
  const desktop = display === 'desktop' || display === 'retina'
  if (display === 'node') {
    if (meta.allocationSampling)
      return meta.trial === 'allocation' && metric === 'bytesPerThousand' ? -30 : undefined
    if (metric === 'step.p95') {
      if (meta.trial === 'throughput') {
        if (scene === 'proc-eight' || scene === 'proc-reflux-eight') return -20
        if (scene === 'hyd-bank') return -30
      }
      if (meta.trial === 'partition' && scene === 'proc-still') return -25
    }
    if (metric === 'step.mean' && scene === 'starter3+starter17') return 20
    if (meta.trial === 'memory') {
      if (metric === 'gc.p95') return -20
      if (metric === 'heap') return -15
    }
  } else if (!meta.frozen) {
    if (metric.startsWith('receipt.')) return desktop ? 100 : 200
    if (/^actions\.(select|pan|zoom|level|menu)\./.test(metric)) return desktop ? 50 : 100
    if (metric === 'worker.inFlight.max') return 2
    if (scene === 'starter' && metric === 'frameApply.p95') return 4
    if (scene === 'starter' && metric === 'age.p95') return 100
    if (meta.speed === 2 && scene !== 'starter') return
    const starter = scene === 'starter'
    const flood = scene === 'hyd-bank'
    if (!starter && !flood && !['proc-eight', 'proc-reflux-eight', 'proc-control'].includes(scene)) return
    if (metric === 'rate') return desktop ? 0.99 : 0.98
    if (meta.speed === 1) {
      const goals = desktop
        ? { starter: 60, flood: 30, production: 45 }
        : { starter: 45, flood: 25, production: 30 }
      const hz = starter ? goals.starter : flood ? goals.flood : goals.production
      if (metric === 'fps') return starter && desktop ? 58 : hz
      if (metric === 'frames.p95') return 2000 / hz
    }
  }
  return undefined
}
