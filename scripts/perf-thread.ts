// node scripts/perf-thread.ts. Runs the production message handlers in
// actual isolates. Browser fallback, touch and responsiveness run separately.
import { Worker } from 'node:worker_threads'
import { serialize } from 'node:v8'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
import type * as Replay from './perf/thread'
import type { Answer, Endpoint } from '@/app/engine/protocol'
const folder = mkdtempSync(join(tmpdir(), 'pf-thread-'))
async function bundle(input: string) {
  const job = await rolldown({ input, resolve: { alias: { '@': resolve('src') } } })
  const { output } = await job.generate({ format: 'esm', codeSplitting: false })
  await job.close()
  return output[0].code
}
const moduleFile = join(folder, 'commands.mjs')
const workerFile = join(folder, 'simulation.mjs')
writeFileSync(moduleFile, await bundle('scripts/perf/thread.ts'))
writeFileSync(
  workerFile,
  `
import {parentPort} from 'node:worker_threads'
globalThis.postMessage=(message,transfer)=>parentPort.postMessage(message,transfer)
${await bundle('src/app/engine/solver.worker.ts')}
parentPort.on('message',data=>globalThis.onmessage({data}))
`,
)
const { replay }: typeof Replay = await import(pathToFileURL(moduleFile).href)
const count = Number(process.env.STEPS ?? 18000)
if (!Number.isSafeInteger(count) || count < 120) throw Error('need at least 120 steps')
// Observe the byte cost here, outside the browser measurements. Structured
// clone metadata varies between engines. Keep it separate from the actual
// byte lengths of transferred buffers.
const totals = { messages: 0, transfer: 0, used: 0, metadata: 0, clock: 0, edits: 0, full: 0 }
const result = await replay(count, () => {
  const thread = new Worker(workerFile)
  const port: Endpoint = {
    onerror: null,
    onmessage: null,
    onmessageerror: null,
    postMessage: (request, transfer) => {
      if (request.kind === 'open') totals.full += serialize(request).byteLength
      if (request.kind === 'edit') totals[request.state ? 'edits' : 'clock'] += serialize(request).byteLength
      thread.postMessage(request, transfer as ArrayBuffer[])
    },
    terminate: () => {
      void thread.terminate()
    },
  }
  thread.on('message', (data: Answer) => {
    totals.messages++
    if (data.kind === 'accepted' && data.delta) {
      const { packet } = data.delta
      totals.transfer += packet.data.buffer.byteLength
      totals.used += packet.data.byteLength
      totals.metadata += serialize({
        ...data,
        delta: { ...data.delta, packet: { names: packet.names } },
      }).byteLength
    }
    port.onmessage?.({ data } as MessageEvent<Answer>)
  })
  thread.on('error', (error) => {
    console.error(error)
    port.onerror?.({ preventDefault() {} } as ErrorEvent)
  })
  thread.on('messageerror', () => port.onmessageerror?.({} as MessageEvent))
  return port
})
console.log(JSON.stringify({ node: process.version, count, ...result, totals }))
