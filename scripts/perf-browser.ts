// PERF_INPUT=... PERF_ROOT=. PERF_REF=... ROUNDS=5 SCREENS=desktop,phone node scripts/perf-browser.ts starter
// Test harness only. The injected hooks and seeded states never ship with Vite builds.
import { chromium, firefox, type Browser } from '@playwright/test'
import { build, preview, type Plugin } from 'vite'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, platform, release, tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { deserialize } from 'node:v8'
import { execFileSync } from 'node:child_process'
import { encode, decode } from './perf/portable.ts'
import { identical } from './perf/compare.ts'
import { applyByFrame } from './perf/ratings.ts'
import type { Command } from './perf/scenarios.ts'
import type { probe } from './perf/screen.ts'

declare global {
  interface Window {
    __probe: typeof probe
  }
}
const env = process.env
const speed = Number(env.SPEED ?? 1)
if (speed !== 1 && speed !== 2) throw Error('SPEED must be 1 or 2')
const seconds = Number(env.WALL_SECONDS ?? 60)
const warmup = Number(env.WARM_SECONDS ?? 10)
const rounds = Number(env.ROUNDS ?? 5)
const actions = Number(env.ACTIONS ?? 0)
const frozen = env.FROZEN === '1'
const driver = env.BROWSER ?? 'chromium'
const input = env.PERF_INPUT
if (!input) throw Error('use PERF_INPUT to specify an exact baseline')
if (
  ![seconds, warmup, rounds, actions].every(Number.isFinite) ||
  seconds <= 0 ||
  warmup < 0 ||
  !Number.isInteger(rounds) ||
  rounds < 1 ||
  actions < 0 ||
  !Number.isInteger(actions)
)
  throw Error('invalid intervals')
if (driver !== 'chromium' && driver !== 'firefox') throw Error('BROWSER must be chromium or firefox')
const scenes = process.argv.slice(2)
if (!scenes.length) scenes.push('starter', 'proc-eight', 'proc-reflux-eight', 'proc-control', 'hyd-bank')
const screens: Record<string, [number, number, number, boolean]> = {
  desktop: [1280, 800, 1, false],
  retina: [1280, 800, 2, false],
  phone: [375, 667, 2, true],
  small: [320, 568, 1, true],
  landscape: [568, 320, 2, true],
}
const displays = (env.SCREENS ?? 'desktop,phone').split(',')
const out = resolve(env.PERF_OUT ?? mkdtempSync(join(tmpdir(), 'pf-screen-')))
mkdirSync(out, { recursive: true })
const workspace = mkdtempSync(join(tmpdir(), 'pf-screen-build-'))

function plugin(root: string): Plugin {
  const test = join(root, 'scripts/perf/screen.ts')
  const portable = join(root, 'scripts/perf/portable.ts')
  return {
    name: 'test-only-browser-metrics',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'virtual:perf-screen') return test
      if (importer === test && id === './portable.ts') return portable
      return null
    },
    load(id) {
      if (id === test || id === portable)
        return readFileSync(
          new URL(id === test ? './perf/screen.ts' : './perf/portable.ts', import.meta.url),
          'utf8',
        )
      return null
    },
    transform(code, id) {
      if (id.endsWith('/src/main.ts')) return code + "\nimport 'virtual:perf-screen'\n"
      if (id.endsWith('/src/app/session.ts') && code.includes('export const stream'))
        return code + '\nglobalThis.__stream=stream\n'
      if (id.endsWith('/src/app/engine/start.ts')) {
        const edited = code
          .replace(
            /new SimulationBridge\(\s*\{/,
            'new SimulationBridge({report:m=>globalThis.__probe?.metric(m),confirmed:(r,ms)=>globalThis.__probe?.accepted(r,ms),',
          )
          .replace('bindSimulation(engine)', 'globalThis.__controller=engine;bindSimulation(engine)')
        if (!edited.includes('globalThis.__controller') || !edited.includes('globalThis.__probe'))
          throw Error('missing worker metrics')
        return edited
      }
      if (id.endsWith('/src/rendering/renderer.ts')) {
        if (!code.includes('export function render(')) throw Error('missing renderer')
        return (
          code.replace('export function render(', 'function draw(') +
          '\nexport function render(dt) { const t=performance.now();draw(dt);globalThis.__probe?.cost("draw",performance.now()-t) }\n'
        )
      }
      if (id.endsWith('/src/app/loop.ts')) {
        const edited = code
          .replace('render(visualDt)', 'render(visualDt);const uiStart=performance.now()')
          .replace(
            'renderObservation(visualDt)',
            'renderObservation(visualDt);globalThis.__probe?.cost("ui",performance.now()-uiStart)',
          )
        if (!edited.includes('performance.now()-uiStart')) throw Error('missing UI metrics')
        return edited
      }
      return null
    },
    generateBundle() {
      for (const id of this.getModuleIds()) {
        if (id.includes('/src/') && !id.includes('/node_modules/') && !id.includes(join(root, 'src') + '/'))
          throw Error('mixed builds ' + id)
      }
    },
  }
}
async function prepare(name: string, directory: string) {
  const root = resolve(directory)
  const outDir = join(workspace, name)
  const start = performance.now()
  await build({ root, logLevel: 'error', build: { outDir, sourcemap: false }, plugins: [plugin(root)] })
  const serving = await preview({
    root,
    logLevel: 'error',
    build: { outDir },
    preview: { host: '127.0.0.1', port: 0, strictPort: false, open: false },
  })
  const address = serving.httpServer.address()
  if (!address || typeof address === 'string') throw Error('missing test server')
  const revision = existsSync(join(root, 'HEAD'))
    ? readFileSync(join(root, 'HEAD'), 'utf8').trim()
    : execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const dirty = existsSync(join(root, 'HEAD'))
    ? null
    : execFileSync('git', ['status', '--short'], { cwd: root, encoding: 'utf8' })
  console.log(JSON.stringify({ name, revision, dirty, root, buildMs: performance.now() - start }))
  return { name, revision, serving, url: 'http://127.0.0.1:' + address.port + '/' }
}
function summary(a: number[]) {
  if (!a.length) return undefined
  const v = [...a].sort((a, b) => a - b)
  const q = (p: number) => v[Math.floor((v.length - 1) * p)]
  return {
    n: v.length,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    max: v.at(-1),
    mean: v.reduce((x, i) => x + i, 0) / v.length,
  }
}
const builds: Awaited<ReturnType<typeof prepare>>[] = []
let browser: Browser | undefined
try {
  if (env.PERF_REF) builds.push(await prepare('a', env.PERF_REF))
  builds.push(await prepare('b', env.PERF_ROOT ?? '.'))
  browser =
    driver === 'firefox'
      ? await firefox.launch()
      : await chromium.launch({
          executablePath: env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
          args: ['--enable-precise-memory-info'],
        })
  const meta = {
    os: platform() + ' ' + release(),
    cpu: cpus()[0]?.model,
    node: process.version,
    browser: driver,
    version: browser.version(),
    speed,
    frozen,
    out,
    warmup,
    seconds,
    rounds,
    actions,
    displays,
    scenes,
  }
  console.log(JSON.stringify(meta))
  writeFileSync(join(out, 'meta.json'), JSON.stringify(meta))
  for (const scene of scenes) {
    if (!/^[a-z0-9-]+$/.test(scene)) throw Error('invalid scene')
    const data = deserialize(readFileSync(join(input, scene + '.input'))) as {
      initial: unknown
      seed: number
      commands: Command[]
    }
    const portable = JSON.stringify(encode(data.initial))
    identical(data.initial, decode(JSON.parse(portable)), 0, 'browser fixture')
    for (const screen of displays) {
      const [width, height, deviceScaleFactor, hasTouch] = screens[screen]!
      for (let index = 0; index < rounds; index++)
        for (const { name: variant, url, revision } of index % 2 ? [...builds].reverse() : builds) {
          const errors: string[] = []
          const page = await browser.newPage({
            viewport: { width, height },
            deviceScaleFactor,
            hasTouch,
            isMobile: driver === 'chromium' && hasTouch,
          })
          page.on('pageerror', (e) => errors.push(e.message))
          page.on('console', (m) => {
            if (m.type() === 'error') errors.push(m.text())
          })
          const begin = performance.now()
          await page.goto(url, { timeout: 90000 })
          await page.evaluate((a) => window.__probe.load(a.portable, a.seed, a.name, a.commands), {
            portable,
            seed: data.seed,
            name: scene,
            commands: data.commands,
          })
          const startup = performance.now() - begin
          if (warmup)
            await page.evaluate((a) => window.__probe.run(a.ms, a.speed, a.frozen), {
              ms: warmup * 1000,
              speed,
              frozen,
            } as const)
          const result = await page.evaluate((a) => window.__probe.run(a.ms, a.speed, a.frozen), {
            ms: seconds * 1000,
            speed,
            frozen,
          } as const)
          const interaction = actions
            ? await page.evaluate((a) => window.__probe.interact(a.n, a.speed, a.commands), {
                n: actions,
                speed,
                commands: env.COMMANDS === '1',
              } as const)
            : undefined
          await page.close()
          const { raw, elapsed, setup, mode, steps, hasTasks } = result
          const frameApply = applyByFrame(raw.packets, raw.packetEnds)
          const record = {
            scene,
            screen,
            variant,
            index,
            revision,
            mode,
            setup,
            startup,
            elapsed,
            steps,
            edits: result.edits,
            fps: (1000 * raw.frames.length) / elapsed,
            rate: frozen ? undefined : (steps * 1000) / (30 * speed * elapsed),
            frames: summary(raw.frames),
            advances: summary(raw.steps),
            draw: summary(raw.draw),
            ui: summary(raw.ui),
            dpr: summary(raw.ratio),
            reducedMs: raw.frames.reduce((ms, dt, i) => ms + (raw.ratio[i]! < setup.fullDpr ? dt : 0), 0),
            frameApply: summary(frameApply.all),
            activeApply: summary(frameApply.active),
            heap: summary(raw.heap.map((v) => v.bytes)),
            age: summary(raw.ages),
            tasks: hasTasks ? { count: raw.tasks.length, ms: summary(raw.tasks) } : undefined,
            worker: Object.fromEntries(
              (
                [
                  'apply',
                  'compute',
                  'encode',
                  'post',
                  'bytes',
                  'transferred',
                  'latency',
                  'queue',
                  'inFlight',
                  'count',
                ] as const
              ).map((k) => [k, summary(raw.packets.filter((m) => m.count > 0).map((m) => m[k]))]),
            ),
            receipt:
              interaction?.mode === 'worker'
                ? Object.fromEntries(Object.entries(interaction.receipt).map(([k, v]) => [k, summary(v)]))
                : undefined,
            actions:
              interaction &&
              Object.fromEntries(Object.entries(interaction.input).map(([k, v]) => [k, summary(v)])),
            errors,
          }
          writeFileSync(
            join(out, [scene, screen, variant, index].join('-') + '.json'),
            JSON.stringify({ record, raw, interaction }),
          )
          console.log(JSON.stringify(record))
          if (errors.length) throw Error(errors.join('\n'))
          if (
            env.EXPECT_WORKER === '1' &&
            variant === 'b' &&
            (mode !== 'worker' || (interaction && interaction.mode !== mode))
          )
            throw Error('worker unavailable')
        }
    }
  }
} finally {
  await browser?.close()
  for (const { serving } of builds) await serving.close()
  rmSync(workspace, { recursive: true, force: true })
}
