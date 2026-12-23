import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
export default defineConfig(({ mode }) => ({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include: mode === 'campaign' ? ['tests/regression/campaign.ts'] : ['tests/**/*.test.ts'],
    testTimeout: 60000,
    maxWorkers: 3,
  },
}))
