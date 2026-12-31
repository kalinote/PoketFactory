// node scripts/perf-report.ts <node-measure.log|browser-results-dir> ... > rounds.csv
// One invocation per set of independent experiments. Node input is the
// JSONL stdout of *one* measure invocation. Keep all raw traces as well.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, basename } from 'node:path'
import { assess, change, field, median, type Series, type Side } from './perf/ratings.ts'

const sources = process.argv.slice(2)
if (!sources.length) throw Error('supply a measure log or a browser results folder')
const metrics = [
  'step.mean',
  'step.p50',
  'step.p95',
  'step.p99',
  'step.max',
  'availableStepsPerSecond',
  'bytesPerThousand',
  'heap',
  'external',
  'rss',
  'gc.n',
  'gc.p95',
  'rate',
  'steps',
  'fps',
  'frames.p50',
  'frames.p95',
  'frames.p99',
  'frames.max',
  'tasks.count',
  'draw.p95',
  'ui.p95',
  'dpr.mean',
  'heap.max',
  'age.p95',
  ...['compute', 'encode', 'apply', 'post', 'latency', 'bytes', 'transferred', 'queue', 'inFlight'].map(
    (k) => 'worker.' + k + (k === 'queue' || k === 'inFlight' ? '.max' : '.p95'),
  ),
  ...['select', 'pan', 'zoom', 'level', 'menu', 'place', 'rotate', 'switch', 'remove'].map(
    (k) => 'actions.' + k + '.p95',
  ),
  ...['place', 'rotate', 'switch', 'remove'].map((k) => 'receipt.' + k + '.p95'),
]
function print(...items: unknown[]) {
  console.log(items.map((v) => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(','))
}
print(
  '输入',
  '浏览器',
  '倍速',
  '场景',
  '屏幕',
  '指标',
  'A 中位数',
  'B 中位数',
  '配对变化中位数',
  '变化单位',
  '考核口径',
  '上限',
  '达标轮数',
  '单项结论',
  'A 逐轮',
  'B 逐轮',
  '逐轮变化',
)
for (const source of sources) {
  const screen = statSync(source).isDirectory()
  const lines: Record<string, unknown>[] = screen
    ? readdirSync(source)
        .filter((p) => p.endsWith('.json') && p !== 'meta.json')
        .map((p) => JSON.parse(readFileSync(join(source, p), 'utf8')).record)
    : readFileSync(source, 'utf8')
        .split('\n')
        .filter((s) => s.startsWith('{'))
        .map((s) => JSON.parse(s))
  const meta = screen
    ? JSON.parse(readFileSync(join(source, 'meta.json'), 'utf8'))
    : lines.find((l) => l.mode === 'measure')
  if (!meta) throw Error('missing measurement header in ' + source)
  const formal = meta.rounds === 5 && (screen ? meta.warmup : meta.preheat) >= 10 && meta.seconds >= 60
  const groups = new Map<string, Map<string, Record<Side, Series>>>()
  for (const row of lines) {
    const side = row?.variant
    if (side !== 'a' && side !== 'b') continue
    const scene = meta.paired
      ? String(meta.paired) + '+' + String(lines.find((l) => l.variant === 'b')?.name)
      : String(row.name ?? row.scene)
    if (formal && (!Number.isFinite(row.elapsed) || Number(row.elapsed) < 60000))
      throw Error('incomplete interval ' + scene)
    const key = scene + '@' + (row.screen ?? 'node')
    const index = Number(row.index)
    if (!Number.isSafeInteger(index) || index < 0) throw Error('bad index ' + key)
    let group = groups.get(key)
    if (!group) groups.set(key, (group = new Map()))
    for (const metric of metrics) {
      const value = field(row, metric)
      if (value === undefined) continue
      let pair = group.get(metric)
      if (!pair) group.set(metric, (pair = { a: new Map(), b: new Map() }))
      if (pair[side].has(index)) throw Error('duplicate ' + [key, metric, side, index].join(' '))
      pair[side].set(index, value)
    }
  }
  if (!groups.size) throw Error('no records in ' + source)
  const raw = (values: Series) => JSON.stringify(Object.fromEntries(values))
  for (const [key, group] of groups) {
    const [scene, display] = key.split('@')
    for (const [metric, { a, b }] of group) {
      const diff = change(a, b, metric === 'rate')
      const budget = limit(metric, scene!, display!)
      const paired = !screen
      const interactive = metric.startsWith('actions.') || metric.startsWith('receipt.')
      const evaluation =
        budget !== undefined && formal && (!interactive || meta.actions * meta.rounds >= 100)
          ? assess(paired ? diff : b, budget)
          : undefined
      print(
        basename(source),
        meta.browser ?? 'Node',
        meta.speed,
        scene,
        display,
        metric,
        median([...a.values()]),
        median([...b.values()]),
        median([...diff.values()]),
        metric === 'rate' ? '百分点' : '%',
        evaluation ? (paired ? '相对 A 变化 %' : 'B 原值') : '',
        budget,
        evaluation?.passing,
        evaluation?.verdict,
        raw(a),
        raw(b),
        raw(diff),
      )
    }
  }
}
// An individual threshold never declares an entire stage passed. Check
// the reference revision, intervals and accuracy evidence independently.
// PERF-4 has two alternative pause/peak criteria. Both stay visible.
function limit(metric: string, scene: string, display: string) {
  const desktop = display === 'desktop' || display === 'retina'
  if (display === 'node') {
    if (metric === 'step.p95') {
      if (scene === 'proc-eight' || scene === 'proc-reflux-eight') return -20
      if (scene === 'proc-still') return -25
      if (scene === 'hyd-bank') return -30
    }
    if (metric === 'step.mean' && scene === 'starter3+starter17') return 20
    if (metric === 'gc.p95') return -20
    if (metric === 'heap') return -15
    if (metric === 'bytesPerThousand') return -30
  } else {
    if (metric.startsWith('receipt.')) return desktop ? 100 : 200
    if (/^actions\.(select|pan|zoom|level|menu)\./.test(metric)) return desktop ? 50 : 100
    if (metric === 'worker.inFlight.max') return 2
    if (scene === 'starter' && metric === 'worker.apply.p95') return 4
    if (scene === 'starter' && metric === 'age.p95') return 100
  }
  return undefined
}
