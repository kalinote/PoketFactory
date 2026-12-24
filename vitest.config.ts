import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
export default defineConfig(({ mode }) => ({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include:
      mode === 'watershed'
        ? ['tests/regression/watershed.ts']
        : mode === 'campaign'
          ? ['tests/regression/campaign.ts']
          : ['tests/**/*.test.ts'],
    // The default compact reporter hides console measurements on passing tests.
    reporters: mode === 'watershed' || process.env.Z_METRICS === '1' ? ['verbose'] : ['default'],
    testTimeout: 60000,
    maxWorkers: 3,
  },
}))
