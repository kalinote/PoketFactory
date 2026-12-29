import { test, expect } from 'vitest'
import { workshopColumn, H, C } from '../../scripts/column'
import { waterScene } from '../../scripts/hyd-scenes'
import { stepSimulation } from '@/simulation/step'
import { panelAt, DOWN } from '@/world/space/geometry'
import { sum } from '@/simulation/space/process'
import { checkpoint } from './experiment'

test('实际热源和冷壁，普通模式重载后自主采出', { timeout: 120000 }, async () => {
  const g = workshopColumn()
  g.runtime.creativeMode = false
  const [, pf] = await checkpoint(g)
  const s = pf.world.space,
    m = s.process!
  for (let i = 0; i < 30 * 120 && sum(m.returned) < 5; i++) stepSimulation(pf, 1 / 30)
  if (process.env.Z_METRICS)
    console.log('P4-live', s.elapsed, sum(m.collected), sum(m.returned), panelAt(s, H, DOWN)?.temp)
  expect(m.splitter).toBe(C)
  expect(sum(m.collected)).toBeGreaterThan(0)
  expect(sum(m.returned)).toBeGreaterThan(0)
  expect(m.heating).toBeGreaterThan(0)
})
test('八组回流支路可并行启动', () => {
  const g = waterScene('proc-reflux-eight')
  expect([...g.world.space.panels.values()].filter((p) => p.fitting === 'spill')).toHaveLength(24)
  for (let i = 0; i < 3; i++) stepSimulation(g, 1 / 30)
})
