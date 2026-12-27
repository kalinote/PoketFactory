// node scripts/benchmark-art.ts or BASELINE=/path/to/checkout node scripts/benchmark-art.ts
// Default: pause the production world and include rasterization via pixel readback.
// --dense: animate a fixed load with native frame timing and no pixel readback.
// Both exclude simulation, layout and network time.
import { chromium } from '@playwright/test'
import { resolve } from 'node:path'
import { createServer } from 'vite'

const dense = process.argv.includes('--dense')
const root = resolve(process.env.BASELINE || '.')
const server = await createServer({
  root,
  cacheDir: resolve(root, 'node_modules/.vite-art'),
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
  logLevel: 'error',
})
try {
  await server.listen()
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
  try {
    const screens: [number, number, number, boolean?][] = [
      [1280, 800, 1],
      [390, 844, 2],
      [390, 844, 3],
      [844, 390, 3],
      [1440, 900, 2],
    ]
    const motion = [
      [390, 844, 3, false],
      [390, 844, 3, true],
    ] as const
    for (const [width, height, scale, adaptive] of dense ? motion : screens) {
      const page = await browser.newPage({
        viewport: { width, height },
        deviceScaleFactor: scale,
        isMobile: width < 900,
        hasTouch: width < 900,
      })
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.addInitScript(() => {
        // Suppress the game's loop at startup. The motion test uses the native
        // scheduler for its own controlled scene after the page has loaded.
        const schedule = window.requestAnimationFrame
        window.requestAnimationFrame = () => 1
        window.addEventListener(
          'load',
          () => {
            window.requestAnimationFrame = schedule
          },
          { once: true },
        )
        localStorage.setItem(
          'pocket_factory_v1',
          JSON.stringify({ mapSeed: 'F-2026', coins: 800, buildings: [] }),
        )
      })
      await page.goto(server.resolvedUrls!.local[0]!)
      if (adaptive !== undefined) {
        const result = await page.evaluate(movingFactory, adaptive)
        if (errors.length) throw Error(errors.join('\n'))
        console.log(JSON.stringify({ width, height, scale, ...result }))
        await page.close()
        continue
      }
      const measurements = await page.evaluate(async () => {
        const load = (path: string) => import('/src/' + path + '.ts')
        const { game } = await load('app/session')
        const { ui } = await load('ui/state')
        const { setupStarterFactory } = await load('world/starter')
        const { cam } = await load('rendering/camera')
        const { render } = await load('rendering/renderer')
        const { ctx, canvas } = await load('rendering/surface')
        setupStarterFactory(game, 'F-2026', undefined, true)
        game.runtime.paused = true
        ui.terrainCacheDirty = true
        const frame = (zoom: number, i: number) => {
          cam.zoom = zoom
          cam.x = ui.viewW / 2 - (22.5 + Math.sin(i / 13) * 2) * ui.tileSize * zoom
          cam.y = ui.viewH / 2 - (21.5 + Math.cos(i / 17) * 1.5) * ui.tileSize * zoom
          const t = performance.now()
          render(0)
          ctx.getImageData(0, 0, 1, 1)
          return performance.now() - t
        }
        const timings = []
        for (const zoom of [0.4, 0.78, 1, 1.38, 2.2]) {
          const first = frame(zoom, 0)
          for (let i = 1; i <= 10; i++) frame(zoom, i)
          const ms = Array.from({ length: 70 }, (_, i) => frame(zoom, i)).sort((a, b) => a - b)
          timings.push({
            zoom,
            first: +first.toFixed(2),
            median: +ms[35]!.toFixed(2),
            p95: +ms[66]!.toFixed(2),
          })
        }
        return { pixels: [canvas.width, canvas.height], timings }
      })
      if (errors.length) throw Error(errors.join('\n'))
      console.log(JSON.stringify({ width, height, scale, ...measurements }))
      await page.close()
    }
  } finally {
    await browser.close()
  }
} finally {
  await server.close()
}

// A render-only load fixture. Keep the cost of the simulation out of this
// comparison and let the browser schedule real frames without pixel readback.
async function movingFactory(adaptive: boolean) {
  const load = (path: string) => import('/src/' + path + '.ts')
  const { game } = await load('app/session')
  const { ui } = await load('ui/state')
  const { cam, refreshCanvasDensity } = await load('rendering/camera')
  const { FrameDensity } = await load('rendering/frame-density')
  const { render } = await load('rendering/renderer')
  const { createBuilding } = await load('buildings/factory')
  const fixture = '/scripts/metric-sites.ts'
  const { drySite } = await import(fixture)
  Object.assign(game, drySite())
  game.runtime.paused = true
  ui.terrainCacheDirty = true
  game.world.hubOrigin = { x: 1, y: 2 }
  const machines = [
    'miner',
    'solar',
    'terminal',
    'compressor',
    'tank',
    'smelter',
    'furnace',
    'assembler',
    'turbine',
    'intake',
    'heat_exchanger',
    'storage',
    'splitter',
    'relay',
    'packer',
    'hydro_turbine',
  ]
  const ores = ['galena_ore', 'iron_ore', 'copper_ore', 'coal']
  const cargo: { progress: number }[] = []
  for (let y = 12; y < 36; y++) {
    for (let x = 8; x < 40; x++) {
      const row = y % 4
      const type = row === 0 ? 'belt' : row === 2 ? 'pipe' : machines[(x + y * 5) % machines.length]
      const b = createBuilding(type, row % 2 ? (x + y) % 4 : 1)
      game.world.grid[y][x] = b
      if (!row) {
        b.item = { type: ores[(x + y / 4) % 4], temp: 25, fromDir: 3, progress: 0, moved: false }
        cargo.push(b.item)
      }
    }
  }
  const quality = new FrameDensity()
  const full = ui.dpr
  const next = () => new Promise<number>((done) => requestAnimationFrame(done))
  const timings = []
  let switches = 0
  for (const zoom of [1, 0.4, 1.33, 2.2]) {
    function draw(t: number, i: number) {
      const target = adaptive ? quality.sample(t, full, false) : full
      if (target !== ui.dpr) {
        refreshCanvasDensity(target)
        switches++
      }
      game.runtime.beltAnimTime = i / 30
      cargo.forEach((b, j) => (b.progress = ((i + j) % 25) / 25))
      cam.zoom = zoom
      cam.x = ui.viewW / 2 - (24 + Math.sin(i / 16) * 4) * ui.tileSize * zoom
      cam.y = ui.viewH / 2 - (24 + Math.cos(i / 16) * 4) * ui.tileSize * zoom
      render(0)
    }
    const start = await next()
    let stamp = start,
      i = 0
    while (stamp - start < 3400) {
      stamp = await next()
      draw(stamp, i++)
    }
    const first = await next()
    stamp = first
    for (i = 0; i < 120; i++) {
      draw(stamp, i)
      stamp = await next()
    }
    timings.push({ zoom, dpr: ui.dpr, switches, fps: +(120000 / (stamp - first)).toFixed(1) })
  }
  return { adaptive, timings }
}
