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

export function assess(values: Series, ceiling: number) {
  const samples = [...values.values()]
  const center = median(samples)
  const passing = samples.filter((v) => v <= ceiling).length
  const complete = [0, 1, 2, 3, 4].every((i) => Number.isFinite(values.get(i))) && values.size === 5
  return {
    center,
    passing,
    verdict: !complete ? '缺测' : center! <= ceiling && passing >= 4 ? '通过' : '未达标',
  }
}

export function field(record: unknown, path: string): number | undefined {
  for (const k of path.split('.')) {
    if (!record || typeof record !== 'object' || !Object.hasOwn(record, k)) return
    record = (record as Record<string, unknown>)[k]
  }
  return typeof record === 'number' && Number.isFinite(record) ? record : undefined
}
