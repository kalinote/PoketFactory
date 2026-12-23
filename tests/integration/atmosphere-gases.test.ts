import { test, expect, vi } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { GAS_KEYS } from '@/data/fluids'
import { setBuildingAt } from '@/world/grid'
import { emitGas, sampleAir, airStock } from '@/simulation/environment/air'
import { stepMedia } from '@/simulation/environment/media'
import { updateIntakes } from '@/simulation/environment/intake'
import { checkpoint, experiment } from './experiment'

// A new catalog entry and a permanent wire index are the only registrations.
// Neither the atmosphere nor the intake or UI needs a branch for this gas.
vi.mock('@/data/species', async (original) => {
  const data = await original<typeof import('@/data/species')>()
  const n = data.SUBSTANCES.n2
  return {
    ...data,
    SUBSTANCES: {
      ...data.SUBSTANCES,
      tracer: { ...n, name: '示踪气体', formula: 'Tr', gas: { key: 'tracer', defaultTemp: 25 } },
    },
  }
})
vi.mock('@/persistence/codec/tables', async (original) => {
  const data = await original<typeof import('@/persistence/codec/tables')>()
  return {
    ...data,
    FLUID_LIST: [...data.FLUID_LIST, 'tracer'],
    SUBSTANCE_LIST: [...data.SUBSTANCE_LIST, 'tracer'],
  }
})

test('ENV-1–5 · 新气体随物质表进入图层、排气、扩散、入管和两种存档', async () => {
  const { g, x, y } = experiment()
  expect(GAS_KEYS).toContain('tracer')
  expect(GAS_KEYS).not.toContain('air')
  expect(emitGas(g, x, y, { tracer: 1 }, 600, 75)).toBe(600)
  stepMedia(g, 0.2)
  const local = sampleAir(g, x + 1, y)
  expect(local.fractions.tracer).toBeGreaterThan(0)
  expect(local.temp).toBeGreaterThan(25)
  const fan = Object.assign(createBuilding('intake', 1), {
    powered: true,
    powerRatio: 1,
    blowMode: 'mixed',
    actualRpm: 1200,
  })
  setBuildingAt(g, x + 1, y, fan)
  const pipe = createBuilding('pipe', 1)
  setBuildingAt(g, x + 2, y, pipe)
  updateIntakes(g, 1 / 6)
  expect(pipe.fluids.tracer).toBeCloseTo(local.fractions.tracer! * 100, 9)
  const source = sampleAir(g, x + 1, y)
  for (const copy of await checkpoint(g)) {
    expect(sampleAir(copy, x + 1, y).fractions.tracer).toBeCloseTo(source.fractions.tracer!, 10)
    const saved = copy.world.grid[y]?.[x + 2]
    expect(saved?.type === 'pipe' && saved.fluids.tracer).toBeCloseTo(pipe.fluids.tracer!, 2)
  }
})

test('ENV-2 · 开放边界的小量新气体随扩散及外界交换衰减', () => {
  const { g, x, y } = experiment()
  emitGas(g, x, y, { tracer: 1 }, 1e-9, 25)
  stepMedia(g, 0.2)
  expect(airStock(sampleAir(g, x + 1, y)).tracer).toBeGreaterThan(0)
  let total = g.world.atmosphere.exported.tracer ?? 0
  for (const cell of g.world.media.values()) total += (cell.amountSL ?? 0) * (cell.fractions.tracer ?? 0)
  expect(total).toBeCloseTo(1e-9, 15)
})
