// node scripts/benchmark-art.ts or BASELINE=/path/to/checkout node scripts/benchmark-art.ts
// Identical camera path and paused production world. Read back one pixel
// to charge canvas rasterization to the current sample. This is not an FPS
// estimate and intentionally excludes simulation, layout and network time.
import { chromium } from '@playwright/test'
import { resolve } from 'node:path'
import { createServer } from 'vite'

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
    for (const [width, height, scale] of [
      [1280, 800, 1],
      [390, 844, 2],
      [390, 844, 3],
      [844, 390, 3],
      [1440, 900, 2],
    ] as const) {
      const page = await browser.newPage({
        viewport: { width, height },
        deviceScaleFactor: scale,
        isMobile: width < 900,
        hasTouch: width < 900,
      })
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.addInitScript(() => {
        window.requestAnimationFrame = () => 1
        localStorage.setItem(
          'pocket_factory_v1',
          JSON.stringify({ mapSeed: 'F-2026', coins: 800, buildings: [] }),
        )
      })
      await page.goto(server.resolvedUrls!.local[0]!)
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
