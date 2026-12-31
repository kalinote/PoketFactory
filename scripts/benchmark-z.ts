// node scripts/benchmark-z.ts  [empty spatial starter starter3 starter17 stack all mixed breach river dam surge]
// Compare with a clean pre-Z checkout via BASELINE=/absolute/path.
// To focus a session set SCREEN=desktop or SCREEN=phone.
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { cpus } from 'node:os'
import { resolve } from 'node:path'
import type { GameState } from '@/core/types/game'

const base = process.env.BASELINE
const root = resolve(base || '.')
const server = await createServer({
  root,
  cacheDir: resolve(root, 'node_modules/.vite-measure'),
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
  logLevel: 'error',
  plugins: [
    {
      name: 'time-fixed-step',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/src/app/engine/bridge.ts'))
          return code.replace(
            'this.options.report?.(',
            `
          if(this.mode==='worker' && req.kind==='advance' && globalThis.__times)
            for(let i=0;i<req.count;i++) globalThis.__times.push(reply.compute/req.count)
          this.options.report?.(`,
          )
        if (id.endsWith('/src/rendering/renderer.ts'))
          return (
            code.replace('export function render(', 'function draw(') +
            `
        export function render(dt) {
          const start = performance.now()
          draw(dt)
          window.__renderTimes?.push(performance.now() - start)
        }`
          )
        if (!id.endsWith('/src/simulation/step.ts')) return
        return (
          code.replace('export function stepSimulation(', 'function tick(') +
          `
       export function stepSimulation(game,dt){
         const start=performance.now()
         tick(game,dt)
         globalThis.__times?.push(performance.now()-start)
       }`
        )
      },
    },
  ],
})
const scenes = process.argv.slice(2)
if (!scenes.length)
  scenes.push(
    ...(base
      ? ['empty', 'starter']
      : ['empty', 'spatial', 'starter', 'starter3', 'starter17', 'stack', 'all', 'mixed', 'breach']),
  )
const seconds = Number(process.env.SECONDS_TO_RUN ?? 60)
const warm = Number(process.env.WARMUP ?? 10)
const speed = Number(process.env.SPEED ?? 1) === 2 ? 2 : 1
await server.listen()
try {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ['--enable-precise-memory-info'],
  })
  try {
    console.log({ root, browser: browser.version(), cpu: cpus()[0]!.model, seconds, warm })
    for (const [screen, width, height, scale] of [
      ['desktop', 1280, 800, 1],
      ['phone', 375, 667, 2],
    ] as const) {
      if (process.env.SCREEN && process.env.SCREEN !== screen) continue
      let fewLayers = 0
      for (const name of scenes) {
        const page = await browser.newPage({
          viewport: { width, height },
          deviceScaleFactor: scale,
          isMobile: screen === 'phone',
          hasTouch: screen === 'phone',
        })
        const errors: string[] = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('console', (m) => {
          if (m.type() === 'error') errors.push(m.text())
        })
        await page.goto(server.resolvedUrls!.local[0]!)
        await page.locator('#favorites button').first().waitFor()
        const report = await page.evaluate(
          async ({ name, seconds, warm, baseline, speed }) => {
            const moduleAt = (path: string) => import('/' + path + '.ts')
            const { game }: { game: GameState } = await moduleAt('src/app/session')
            game.runtime.paused = true
            const { setupStarterFactory } = await moduleAt('src/world/starter')
            const { makeEmptyGrid } = await moduleAt('src/world/grid')
            const { recomputePowerGrid } = await moduleAt('src/simulation/electricity/power')
            const { encodeSaveString } = await moduleAt('src/persistence/codec/encode')
            const { decodeBody } = await moduleAt('src/persistence/codec/decode')
            const { decodeEnvelope } = await moduleAt('src/persistence/codec/envelope')
            const { serializeGame } = await moduleAt('src/persistence/json/serialize')
            const { restoreJson } = await moduleAt('src/persistence/json/restore')
            const windy = name === 'valley'
            const climate = windy
              ? (await moduleAt('src/data/atmosphere')).atmospherePreset('valley')
              : undefined
            setupStarterFactory(game, 'F-2026', climate, !baseline && (name === 'starter' || windy))
            if (name === 'empty' || name === 'spatial') {
              game.world.grid = makeEmptyGrid()
              recomputePowerGrid(game)
            }
            const hooks = baseline ? {} : await (await moduleAt('scripts/z-scenes')).scene(name)
            if (baseline) game.emit({ type: 'restored' })
            const frame = () => new Promise<number>((done) => requestAnimationFrame(done))
            const timing = window as typeof window & { __times?: number[]; __renderTimes?: number[] }
            const heap = () =>
              (performance as Performance & { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize
            game.runtime.speedMult = speed === 2 ? 2 : 1
            game.runtime.paused = false
            const begin = await frame()
            while ((await frame()) - begin < 1000 * warm) {
              /* warm up the same renderer */
            }
            const start = await frame()
            const steps: number[] = []
            const renderTimes: number[] = [],
              gaps: number[] = []
            timing.__renderTimes = renderTimes
            timing.__times = steps
            const before = performance.now()
            hooks.breach?.()
            const openMs = performance.now() - before
            let elapsed = 0,
              frames = 0,
              peak = heap(),
              maxActive = 0,
              maxCurrents = 0,
              recovery: number | undefined
            const active = () => game.world.space?.active || game.world.media.size
            const samples: number[] = []
            let prev = start,
              maxGap = 0
            while (elapsed < seconds) {
              const now = await frame()
              maxGap = Math.max(maxGap, now - prev)
              gaps.push(now - prev)
              if (elapsed >= samples.length * 10) samples.push(Math.round(heap() / 1048576))
              prev = now
              elapsed = (now - start) / 1000
              frames++
              peak = Math.max(peak, heap())
              maxActive = Math.max(maxActive, active())
              maxCurrents = Math.max(maxCurrents, game.world.space?.currents?.size ?? 0)
              if (recovery === undefined && hooks.settled?.()) recovery = elapsed
            }
            timing.__times = undefined
            timing.__renderTimes = undefined
            renderTimes.sort((a, b) => a - b)
            gaps.sort((a, b) => a - b)
            game.runtime.paused = true
            if (!steps.length) throw Error('未收集到步长')
            steps.sort((a, b) => a - b)
            const round = (n: number) => Number(n.toFixed(3))
            const local = JSON.stringify(serializeGame(game))
            const code = await encodeSaveString(game)
            const localStart = performance.now()
            restoreJson(local)
            const jsonMs = performance.now() - localStart
            const pfStart = performance.now()
            decodeBody(await decodeEnvelope(code))
            const pfMs = performance.now() - pfStart
            return {
              scenario: name,
              speed,
              layers: game.world.space?.enabled ? game.world.space.maxZ - game.world.space.minZ + 1 : 1,
              wall: round(elapsed),
              simulated: round(steps.length / 30),
              fps: round(frames / elapsed),
              mean: round(steps.reduce((a, b) => a + b, 0) / steps.length),
              median: round(steps[Math.floor(steps.length / 2)]!),
              p95: round(steps[Math.floor(0.95 * steps.length)]!),
              max: round(steps.at(-1)!),
              active: active(),
              maxActive,
              maxCurrents,
              liquids: game.world.space?.liquids?.size ?? 0,
              riverCells: game.world.space?.hydrology?.channel.size ?? 0,
              deposits: game.world.space?.deposits?.size ?? 0,
              panels: game.world.space?.panels?.size ?? 0,
              grainCells: game.world.space?.grains?.size ?? 0,
              maxGap: round(maxGap),
              frameP95: round(gaps[Math.floor(0.95 * gaps.length)]!),
              renderMedian: round(renderTimes[Math.floor(renderTimes.length / 2)]!),
              renderP95: round(renderTimes[Math.floor(0.95 * renderTimes.length)]!),
              heapSamplesMiB: samples,
              heapMiB: round(peak / 1048576),
              jsonBytes: new TextEncoder().encode(local).length,
              codeChars: code.length,
              jsonMs: round(jsonMs),
              pfMs: round(pfMs),
              openMs: hooks.breach ? round(openMs) : undefined,
              recovery: recovery && round(recovery),
            }
          },
          { name, seconds, warm, speed, baseline: !!base },
        )
        if (errors.length) throw Error(errors.join('\n'))
        console.log(JSON.stringify({ screen, ...report }))
        if (seconds >= 60 && warm >= 10) {
          if (
            ['starter', 'starter3', 'starter17', 'all'].includes(name) &&
            (report.fps < 30 || report.simulated < 59 || report.p95 >= 20)
          )
            process.exitCode = 1
          if (['mixed', 'breach', 'surge'].includes(name) && !report.recovery) process.exitCode = 1
          if (name === 'starter3') fewLayers = report.mean
          if (name === 'starter17' && fewLayers > 0) {
            const overhead = report.mean / fewLayers - 1
            console.log(screen, '3→17 layers', (100 * overhead).toFixed(2) + '%')
            if (overhead > 0.2) process.exitCode = 1
          }
        }
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
} finally {
  await server.close()
}
