import { test, expect } from 'vitest'
import { execFileSync } from 'node:child_process'

test('原始构建和回归测试', () => {
  expect(execFileSync('python3', ['build.py'], { encoding: 'utf8' })).toContain('All 26 regression suites')
})
