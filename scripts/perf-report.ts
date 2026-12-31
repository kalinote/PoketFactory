// node scripts/perf-report.ts <node-measure.log|browser-results-dir> ... > rounds.csv
// One invocation per set of independent experiments. Node input is the
// JSONL stdout of *one* measure invocation. Keep all raw traces as well.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, basename } from 'node:path'
import { assess, change, field, limitFor, median, type Series, type Side } from './perf/ratings.ts'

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
  'reducedMs',
  'startup',
  'advances.max',
  'frameApply.p95',
  'activeApply.p95',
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
  '判定方向',
  '目标',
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
  const counts = new Map<string, number>()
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
      if (side === 'b' && (metric.startsWith('actions.') || metric.startsWith('receipt.'))) {
        const k = key + ':' + metric
        const n = field(row, metric.replace(/p95$/, 'n'))
        counts.set(k, (counts.get(k) ?? 0) + (n ?? 0))
      }
      pair[side].set(index, value)
    }
  }
  if (!groups.size) throw Error('no records in ' + source)
  const raw = (values: Series) => JSON.stringify(Object.fromEntries(values))
  for (const [key, group] of groups) {
    const [scene, display] = key.split('@')
    for (const [metric, { a, b }] of group) {
      const diff = change(a, b, metric === 'rate')
      const budget = limitFor(metric, scene!, display!, meta)
      const atLeast = metric === 'rate' || metric === 'fps'
      const paired = !screen
      const interactive = metric.startsWith('actions.') || metric.startsWith('receipt.')
      const evaluation =
        budget !== undefined && formal && (!interactive || (counts.get(key + ':' + metric) ?? 0) >= 100)
          ? assess(paired ? diff : b, budget, atLeast)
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
        budget === undefined ? '' : atLeast ? '≥' : '≤',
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
