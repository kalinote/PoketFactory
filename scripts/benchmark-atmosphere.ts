// node scripts/benchmark-atmosphere.ts — local browser measurements, no production endpoints.
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, strictPort: false },
  logLevel: 'error',
})
await server.listen()
try {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
  try {
    for (const [width, height, isMobile] of [
      [1280, 800, false],
      [390, 844, true],
    ] as const) {
      const page = await browser.newPage({
        viewport: { width, height },
        isMobile,
        hasTouch: isMobile,
        deviceScaleFactor: isMobile ? 2 : 1,
      })
      page.on('pageerror', (error) => {
        throw error
      })
      await page.goto(server.resolvedUrls!.local[0]!)
      console.log('Chromium', browser.version(), width + '×' + height)
      const rows = await page.evaluate(
        async (path) => (await import(path)).benchmark(),
        '/scripts/atmosphere-scenes.ts',
      )
      console.table(rows)
      await page.close()
    }
  } finally {
    await browser.close()
  }
} finally {
  await server.close()
}
