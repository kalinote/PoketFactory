import { expect, test, vi } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { stepChamber } from '@/simulation/thermal/chamber'
import { stepCoal } from '@/simulation/electricity/coal'
import { experiment, checkpoint } from './experiment'

// Give an existing solid a test-only fuel property. Its wire ID, the
// firebox and the prime mover are unchanged. The fixture is not game data.
vi.mock('@/data/species', async (original) => {
  const m = await original<typeof import('@/data/species')>()
  return {
    ...m,
    SUBSTANCES: {
      ...m.SUBSTANCES,
      cufes2: {
        ...m.SUBSTANCES.cufes2,
        fuel: { burnTime: 6, releaseKJ: 380, flueSL: { so2: 480 }, reaction: 'test_burn' },
      },
    },
  }
})

test('同一种新增燃料分别在火炉和发电机使用，读档后耗尽，烟气和功率按燃料属性变化', async () => {
  const { g, x, y } = experiment()
  const oven = createBuilding('furnace', 1)
  const generator = createBuilding('coal_gen', 1)
  oven.fuelBuf = [{ type: 'copper_ore', temp: 25 }]
  setBuildingAt(g, x, y, oven)
  setBuildingAt(g, x + 2, y, generator)
  expect(tryInsertItem(g, x + 2, y, 'iron_ingot', 1)).toBe(false)
  expect(tryInsertItem(g, x + 2, y, 'copper_ore', 1)).toBe(true)
  stepChamber(g, x, y, oven, 0.25)
  stepCoal(g, x + 2, y, generator, 0.25)
  expect(oven.thermal?.flue?.products.so2).toBeCloseTo(80)
  expect(oven.thermal?.flue?.products.co2).toBeUndefined()
  expect(generator.energy?.generationKW).toBeCloseTo(40)
  expect(generator.energy?.heatKW).toBeCloseTo(55)
  expect(generator.energy?.products.so2).toBeCloseTo(120)
  for (const state of [g, ...(await checkpoint(g))]) {
    const f = getBuildingAt(state, x, y),
      p = getBuildingAt(state, x + 2, y)
    if (f?.type !== 'furnace' || p?.type !== 'coal_gen') throw new Error('燃烧室丢失')
    expect(f.activeFuelId).toBe('copper_ore')
    expect(f.burnTimer).toBeCloseTo(5.75)
    expect(p.activeFuelId).toBe('copper_ore')
    expect(p.burnTimer).toBeCloseTo(3.75)
    stepChamber(state, x, y, f, 1)
    expect(f.thermal?.flue?.products.so2).toBeCloseTo(80)
    stepCoal(state, x + 2, y, p, 5)
    expect(p.energy?.generationKW).toBeCloseTo(30)
    expect(p.energy?.products.so2).toBeCloseTo(90)
    stepCoal(state, x + 2, y, p, 0.1)
    expect(p.energy).toMatchObject({ generationKW: 0, heatKW: 0 })
  }
})
