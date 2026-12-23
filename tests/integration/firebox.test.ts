import { expect, test, vi } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { stepChamber } from '@/simulation/thermal/chamber'
import { experiment, checkpoint } from './experiment'

// Give an existing solid a test-only fuel property. Its wire ID, the
// firebox are unchanged. The fixture is not game data.
vi.mock('@/data/species', async (original) => {
  const m = await original<typeof import('@/data/species')>()
  return {
    ...m,
    SUBSTANCES: {
      ...m.SUBSTANCES,
      cufes2: {
        ...m.SUBSTANCES.cufes2,
        fuel: { burnTime: 6, releaseKJ: 380, flueSL: { so2: 480 } },
      },
    },
  }
})

test('火炉使用新增燃料，读档后耗尽，烟气按燃料属性变化', async () => {
  const { g, x, y } = experiment()
  const oven = createBuilding('furnace', 1)
  oven.fuelBuf = [{ type: 'copper_ore', temp: 25 }]
  setBuildingAt(g, x, y, oven)
  stepChamber(g, x, y, oven, 0.25)
  expect(oven.thermal?.flue?.products.so2).toBeCloseTo(80)
  expect(oven.thermal?.flue?.products.co2).toBeUndefined()
  for (const state of [g, ...(await checkpoint(g))]) {
    const f = getBuildingAt(state, x, y)
    if (f?.type !== 'furnace') throw new Error('燃烧室丢失')
    expect(f.activeFuelId).toBe('copper_ore')
    expect(f.burnTimer).toBeCloseTo(5.75)
    stepChamber(state, x, y, f, 1)
    expect(f.thermal?.flue?.products.so2).toBeCloseTo(80)
    stepChamber(state, x, y, f, 5)
    expect(f.burnTimer).toBe(0)
  }
})
