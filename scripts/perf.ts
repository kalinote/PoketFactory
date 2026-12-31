// node scripts/perf.ts compare|profile|measure [scene ...]
// PERF_REF points at an independent reference checkout. No in-game scenario entry point.
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { cpus, tmpdir, platform, release } from 'node:os'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { Session } from 'node:inspector/promises'
import { PerformanceObserver } from 'node:perf_hooks'
import { deserialize, serialize } from 'node:v8'
import { WakeLog } from './perf/wake.ts'
import { ReactionLog } from './perf/reactions.ts'
import { engine } from './perf/loader.ts'
import { identical, receipts, state } from './perf/compare.ts'
import type { GameEvent, GameState } from '@/core/types/game'
import type { Command } from './perf/scenarios'

type Engine = Awaited<ReturnType<typeof engine>>
const [mode, ...scenes] = process.argv.slice(2)
if (!['profile', 'compare', 'measure'].includes(mode ?? '')) throw Error('use compare, profile or measure')
const options = process.env
const out = resolve(options.PERF_OUT ?? mkdtempSync(join(tmpdir(), 'pf-run-')))
const count = Number(options.STEPS ?? (mode === 'compare' ? 1800 : 600))
const reportEvery = Number(options.REPORT_EVERY ?? 0)
const every = Number(options.INTERVAL ?? (count <= 1800 ? 1 : 30))
const warm = Number(options.WARM_STEPS ?? 120)
const seconds = Number(options.WALL_SECONDS ?? 0)
const preheat = Number(options.WARM_SECONDS ?? 0)
if (!(seconds >= 0 && preheat >= 0 && Number.isFinite(seconds + preheat)) || (mode !== 'measure' && seconds))
  throw Error('use WALL_SECONDS and WARM_SECONDS for measurement only')
if ((options.PERF_WAKE === '1' || options.PERF_REACTIONS === '1') && mode !== 'compare')
  throw Error('visit and reaction logging is only available during comparisons')
const paired = options.PERF_PAIR
if (paired && (mode !== 'measure' || !/^[a-z0-9-]+$/.test(paired) || scenes.length !== 1 || options.PERF_REF))
  throw Error('use PERF_PAIR with one measured scene and one engine')
const seed = Number(options.SEED ?? 462)
const speed = Number(options.SPEED ?? 1)
if (speed !== 1 && speed !== 2) throw Error('speed must be 1 or 2')
const rounds = Number(options.ROUNDS ?? 1)
if (
  ![count, every, rounds].every((n) => Number.isSafeInteger(n) && n > 0) ||
  !Number.isSafeInteger(warm) ||
  warm < 0
)
  throw Error('invalid count')
if (!scenes.length)
  scenes.push('starter', 'thermal', 'reaction', 'edge', 'control', 'reflux', 'air', 'reload')
const root = options.PERF_ROOT ?? '.'
const reference = options.PERF_REF ?? root
function revision(directory: string) {
  const file = join(directory, 'HEAD')
  if (existsSync(file)) return readFileSync(file, 'utf8').trim()
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', cwd: directory }).trim()
  } catch {
    return 'unknown'
  }
}
console.log(
  JSON.stringify({
    out,
    revisions: [revision(reference), revision(root)],
    os: platform() + ' ' + release(),
    offset: Number(options.PERF_OFFSET ?? 0),
    coldEvery: Number(options.PERF_COLD ?? 0),
    input: options.PERF_INPUT,
    cache: options.PERF_CACHE,
    mode,
    trial: options.PERF_TRIAL,
    allocationSampling: !!options.SAMPLE_ALLOC,
    cpu: cpus()[0]?.model,
    node: process.version,
    root,
    reference,
    count,
    every,
    warm,
    seconds,
    preheat,
    paired,
    edge: options.PERF_EDGE ?? 8,
    seed,
    speed,
    rounds,
  }),
)
const run = await engine(root, out, 'b', mode === 'profile')
const ref = mode === 'compare' || options.PERF_REF ? await engine(reference, out, 'a') : undefined

// Nested calls get independent inclusive and self time. Store totals per fixed step.
const timers = new Map<string, { inner: number; total: number; calls: number }>()
const stack: { start: number; children: number; record: { inner: number; total: number; calls: number } }[] =
  []
Object.assign(globalThis, {
  __perfCount(k: string, n: number) {
    let record = timers.get(k)
    if (!record) timers.set(k, (record = { inner: 0, total: 0, calls: 0 }))
    record.calls += n
  },
  __perfEnter(k: string) {
    let record = timers.get(k)
    if (!record) timers.set(k, (record = { inner: 0, total: 0, calls: 0 }))
    stack.push({ record, start: performance.now(), children: 0 })
  },
  __perfLeave() {
    const frame = stack.pop()!
    const ms = performance.now() - frame.start
    frame.record.total += ms
    frame.record.inner += ms - frame.children
    frame.record.calls++
    const parent = stack.at(-1)
    if (parent) parent.children += ms
  },
})

function attach(api: Engine, g: GameState) {
  const random = api.mulberry32(seed)
  let draws = 0
  const events: GameEvent[] = []
  g.random = () => {
    draws++
    return random()
  }
  g.emit = (e) => {
    if (mode === 'compare') events.push(e)
  }
  g.storage = null
  return { g, events, draws: () => draws }
}
function scene(api: Engine, name: string) {
  // By default both fixtures are built independently. PERF_INPUT reuses
  // an A/A-verified recording and still decodes a fresh graph per run.
  if (options.PERF_INPUT) {
    const data = deserialize(readFileSync(join(options.PERF_INPUT, name + '.input'))) as {
      initial: GameState
      commands: Command[]
      seed: number
    }
    if (data.seed !== seed) throw Error('incompatible seed')
    return { ...attach(api, data.initial), commands: data.commands }
  }
  if (options.PERF_CACHE && mode !== 'compare') {
    const file = join(options.PERF_CACHE, name + '.v8')
    mkdirSync(options.PERF_CACHE, { recursive: true })
    if (!existsSync(file)) {
      const { g, commands } = (ref ?? api).fixture(name)
      writeFileSync(file, serialize({ g: state(g), commands }))
    }
    const data = deserialize(readFileSync(file)) as { g: GameState; commands: Command[] }
    return { ...attach(api, data.g), commands: data.commands }
  }
  const { g, commands } = api.fixture(name)
  return { ...attach(api, g), commands }
}
function advance(api: Engine, part: ReturnType<typeof scene>, n: number) {
  for (const cmd of part.commands) if (cmd.step === n) api.apply(part.g, cmd.action)
  api.step(part.g, 1 / 30)
}

function compare(name: string) {
  const chemistry = options.PERF_REACTIONS === '1' ? new ReactionLog() : undefined
  if (chemistry) Object.assign(globalThis, { __perfReact: chemistry })
  const wake = options.PERF_WAKE === '1' ? new WakeLog() : undefined
  if (wake) Object.assign(globalThis, { __perfWake: wake })
  const a = scene(ref!, name),
    b = scene(run, name)
  const initial = state(a.g)
  identical(a.commands, b.commands, 0, 'commands')
  identical(initial, state(b.g), 0, 'initial')
  writeFileSync(join(out, name + '.input'), serialize({ initial, seed, commands: a.commands }))
  const first = ref!.balance(a.g)
  const opening = ref!.accounts(a.g)
  identical(opening, run.accounts(b.g), 0, 'initial regional balance')
  const traces: {
    allCells?: ReturnType<ReactionLog['read']>
    domains: number
    external: ReturnType<Engine['accounts']>['external']
    generated: ReturnType<Engine['accounts']>['generated']
    residual: ReturnType<Engine['residual']>
    deviceStock: ReturnType<Engine['accounts']>['devices']
    heatExchange: number
    reactionHeat: number
    step: number
    active: number
    events: string[]
    moles: ReturnType<Engine['balance']>['moles']
    heat: number
    ledger: object
  }[] = []
  const timeline = (g: GameState, other: GameState, n: number, events: GameEvent[]) => {
    const record = ref!.accounts(g)
    const witness = run.accounts(other)
    identical(record, witness, n, 'regional balance / boundaries')
    const residual = ref!.residual(opening, record)
    identical(residual, run.residual(opening, witness), n, 'heat and species residuals')
    const { moles, heat } = ref!.balance(g)
    traces.push({
      step: n,
      residual,
      allCells: chemistry?.read(residual, opening, record),
      domains: record.domains.length,
      external: record.external,
      generated: record.generated,
      deviceStock: record.devices,
      heatExchange: record.boundaryHeat,
      reactionHeat: record.reactionHeat,
      events: events.map((e) => e.type),
      active: g.world.space.active,
      moles,
      heat,
      ledger: { ...g.world.space.ledger },
    })
  }
  let eventCount = 0,
    checks = 0
  // A coarse pass is followed by a deterministic dense replay up to the failing checkpoint.
  let end = count
  function pair(left: typeof a, right: typeof b, interval: number, from = 0) {
    const clock = run.createFrameClock(),
      otherClock = ref!.createFrameClock()
    let due = 0,
      frame = 0,
      afterEvent = false
    for (let step = 1; step <= end; step++) {
      while (!due) {
        const runtime = { speedMult: speed as 1 | 2, paused: false }
        const t = (frame++ * 1000) / 60
        const batch = clock(t, runtime)
        identical(batch, otherClock(t, runtime), step, 'clock')
        due = batch.steps
      }
      due--
      chemistry?.begin()
      wake?.begin(step, right.commands)
      advance(ref!, left, step)
      if (options.PERF_COLD && step % Number(options.PERF_COLD) === 0)
        Object.assign(right.g, structuredClone(state(right.g)))
      advance(run, right, step)
      const changed =
        left.events.some((e) => e.type !== 'tick') ||
        left.commands.some((c) => c.step === step || c.step === step + 1)
      try {
        chemistry?.end(step)
        wake?.end()
        identical(left.events, right.events, step, 'events')
        identical(left.draws(), right.draws(), step, 'RNG calls')
        identical(receipts(left.g), receipts(right.g), step, 'receipts')
        if (step >= from && (step % interval === 0 || step === end || changed || afterEvent)) {
          identical(state(left.g), state(right.g), step, 'world')
          checks++
          if (step % 30 === 0 || step === end) timeline(left.g, right.g, step, left.events)
        }
      } catch (error) {
        if (interval === 1) throw error
        end = step
        pair(scene(ref!, name), scene(run, name), 1, Math.max(1, step - interval))
        throw error
      }
      if (reportEvery && step % reportEvery === 0) {
        console.log('#', new Date().toISOString(), name, step, checks, left.g.world.space.active)
      }
      afterEvent = changed
      eventCount += left.events.length
      left.events.length = right.events.length = 0
    }
  }
  pair(a, b, every)
  if (chemistry) writeFileSync(join(out, name + '.reactions.json'), JSON.stringify(chemistry.entries))
  if (wake) {
    writeFileSync(join(out, name + '.wake.json'), JSON.stringify(wake.events))
    writeFileSync(join(out, name + '.visits.json'), JSON.stringify(wake.counts))
  }
  writeFileSync(join(out, name + '.trace.json'), JSON.stringify(traces))
  const final = ref!.balance(a.g)
  identical(final, run.balance(b.g), count, 'spatial moles & enthalpy')
  return { name, steps: count, checks, events: eventCount, draws: a.draws(), first, final, exact: true }
}
function summary(input: number[]) {
  const a = input.slice().sort((a, b) => a - b)
  const at = (p: number) => a[Math.floor(p * (a.length - 1))]
  return {
    n: a.length,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    max: a.at(-1),
    mean: a.reduce((s, n) => s + n, 0) / Math.max(1, a.length),
  }
}
async function measure(api: Engine, name: string, index: number, variant: string) {
  const started = performance.now()
  if (preheat) {
    const cold = scene(api, name)
    const begin = performance.now()
    for (let i = 1; performance.now() - begin < preheat * 1000; i++) advance(api, cold, i)
  }
  const part = scene(api, name)
  for (let i = 1; i <= warm; i++) advance(api, part, i)
  timers.clear()
  const times: number[] = [],
    gc: number[] = []
  const obs = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) gc.push(entry.duration)
  })
  if (seconds || options.SAMPLE_ALLOC) global.gc?.()
  obs.observe({ entryTypes: ['gc'] })
  const w = part.g.world,
    s = w.space
  let heap = 0,
    external = 0,
    peak = 0
  let rss = 0
  const session = options.SAMPLE_ALLOC ? new Session() : undefined
  if (session) {
    session.connect()
    await session.post('HeapProfiler.enable')
    await session.post('HeapProfiler.startSampling', {
      samplingInterval: 32768,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    })
  }
  const before = process.cpuUsage()
  const origin = performance.now()
  const phases = new Map<string, number[]>()
  for (let i = 0; seconds ? performance.now() - origin < seconds * 1000 : i < count; i++) {
    const start = performance.now()
    advance(api, part, i + warm + 1)
    times.push(performance.now() - start)
    peak = Math.max(peak, s.active)
    if (i % 30 === 0) {
      const m = process.memoryUsage()
      rss = Math.max(rss, m.rss)
      heap = Math.max(heap, m.heapUsed)
      external = Math.max(external, m.arrayBuffers)
    }
    if (mode === 'profile')
      for (const [key, r] of timers) {
        for (const field of ['inner', 'total', 'calls'] as const) {
          const id = key + '.' + field
          let list = phases.get(id)
          if (!list) phases.set(id, (list = Array(count).fill(0)))
          list[i] = r[field]
          r[field] = 0
        }
      }
  }
  const elapsed = performance.now() - origin
  const cpu = process.cpuUsage(before)
  let allocated: number | undefined
  if (session) {
    const { profile } = await session.post('HeapProfiler.stopSampling')
    session.disconnect()
    function bytes(node: typeof profile.head): number {
      return node.selfSize + node.children.reduce((n, c) => n + bytes(c), 0)
    }
    allocated = bytes(profile.head)
    writeFileSync(join(out, `${name}-${variant}-${index}.heapprofile`), JSON.stringify(profile))
  }
  await new Promise((done) => setImmediate(done))
  await new Promise((done) => setImmediate(done))
  obs.disconnect()
  const counters = Object.fromEntries([...phases].map(([k, v]) => [k, summary(v)]))
  writeFileSync(join(out, `${name}-${variant}-${index}.json`), JSON.stringify({ times, cpu, gc, counters }))
  return {
    name,
    index,
    variant,
    startupMs: origin - started,
    elapsed,
    availableStepsPerSecond: (1000 * times.length) / elapsed,
    bytesPerThousand: allocated === undefined ? undefined : (1000 * allocated) / times.length,
    step: summary(times),
    gc: summary(gc),
    peak,
    heap,
    external,
    rss,
    allocated,
    levels: 1 + s.levels.size,
    species: Object.keys(api.balance(part.g).moles).length,
    controllers:
      (s.nodes?.length ?? 0) +
      [w, ...s.levels.values()].reduce(
        (n, l) => n + l.grid.flat().filter((b) => b && 'control' in b && b.control).length,
        0,
      ),
    panels: s.panels.size,
    liquids: s.liquids.size,
    buildings: [w, ...s.levels.values()].reduce((n, l) => n + l.grid.flat().filter(Boolean).length, 0),
    stages: [...phases]
      .filter(([k]) => k.endsWith('.inner'))
      .map(([k, v]) => ({ k, ms: summary(v).mean }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 8),
  }
}
for (const name of scenes) {
  if (!/^[a-z0-9-]+$/.test(name)) throw Error('invalid scene name')
  if (mode === 'compare') console.log(JSON.stringify(compare(name)))
  else
    for (let i = 0; i < rounds; i++) {
      const variants: [string, Engine][] = [['b', run]]
      if (ref && mode === 'measure') variants.push(['a', ref])
      if (paired) variants.push(['a', run])
      if (!(i % 2)) variants.reverse()
      for (const [key, api] of variants)
        console.log(JSON.stringify(await measure(api, paired && key === 'a' ? paired : name, i, key)))
    }
}
