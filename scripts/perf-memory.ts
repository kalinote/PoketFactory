// node --expose-gc scripts/perf-memory.ts
import { setImmediate } from 'node:timers/promises'
import { engine } from './perf/loader.ts'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
if (!global.gc) throw Error('run with --expose-gc')
const engineAPI = await engine(
  process.env.PERF_ROOT ?? '.',
  mkdtempSync(join(tmpdir(), 'pf-memory-')),
  'cycles',
)
const cycle = await engineAPI.churn()
async function collect() {
  await setImmediate()
  global.gc!()
  await setImmediate()
  global.gc!()
  return process.memoryUsage()
}
// Warm the codecs and JIT before measuring retained heap. Returning a
// WeakRef does not keep an unrelated factory alive across the task boundary.
for (let i = 0; i < 20; i++) await cycle(i)
await collect()
const samples = []
for (let i = 0; i <= 50; i++) {
  const old = await cycle(i)
  const m = await collect()
  if (old.deref()) throw Error('previous world retained at cycle ' + i)
  samples.push({ cycle: i, ...m, retained: m.heapUsed + m.arrayBuffers })
}
const first = samples[0]!,
  last = samples.at(-1)!
const growth = last.retained / first.retained - 1
console.log(JSON.stringify({ node: process.version, growth, samples }))
if (growth > 0.05) throw Error('retained memory grew more than 5%')
