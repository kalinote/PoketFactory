import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  tsconfig: './tsconfig.node.json',
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
    trace: 'retain-on-failure',
  },
  webServer: {
    gracefulShutdown: { signal: 'SIGTERM', timeout: 3000 },
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:4173',
  },
})
