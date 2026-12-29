import { vi, expect, test } from 'vitest'
import { column, tick, C } from '../../scripts/column'
import { startProcess, results, sum } from '@/simulation/space/process'
import { faceKey } from '@/world/space/geometry'

vi.mock('@/data/species', async (original) => {
  const data = await original<typeof import('@/data/species')>()
  const { ch3oh: a, h2o: b } = data.SUBSTANCES
  function pair(key: string, base: typeof a, curve: typeof a) {
    return {
      ...base,
      legacyBoilRule: undefined,
      name: key,
      boilK: curve.boilK,
      dHvap: curve.dHvap,
      liquid: { key, defaultTemp: 25 },
      gas: { key: key + '_v', defaultTemp: 100 },
    }
  }
  return {
    ...data,
    SUBSTANCES: {
      ...data.SUBSTANCES,
      twinA: pair('twinA', a, a),
      twinB: pair('twinB', a, a),
      switchA: pair('switchA', a, b),
      switchB: pair('switchB', b, a),
    },
  }
})
test.each(['twin', 'switch'])('P4-D 仅注入物性表 · %s', { timeout: 180000 }, (kind) => {
  const g = column(0.012, 0, kind + 'A', kind + 'B', 1500),
    s = g.world.space
  const m = startProcess(g, C, faceKey(s, C, 1), faceKey(s, C, 3))!
  for (let i = 0; i < 9000 && sum(m.collected) < 75; i++) tick(g, 1 / 30, true, 2700, 10)
  const { purity, out } = results(m, kind + 'A')
  if (process.env.Z_METRICS) console.log(kind, out, purity)
  expect(out).toBeGreaterThanOrEqual(75)
  if (kind === 'twin') expect(Math.abs(purity! - 0.3)).toBeLessThan(0.005)
  else expect(purity).toBeLessThan(0.3)
})
