import { expect, expectTypeOf, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { isBelt, isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import type { Building } from '@/core/types/building'
import { COSTS, isBuildingId } from '@/data/buildings'
import type { BuildingId } from '@/data/buildings'

test('按类型缩小建筑字段范围，矿机不能持有反应腔字段', () => {
  const miner = createBuilding('miner', 1)
  expectTypeOf(miner).toEqualTypeOf<Building<'miner'>>()
  expectTypeOf(miner.timer).toBeNumber()
  expectTypeOf<'chamberTemp'>().not.toMatchTypeOf<keyof typeof miner>()
  expectTypeOf(createBuilding('smelter', 1).chamberTemp).toBeNumber()
  expectTypeOf<'unknown'>().not.toMatchTypeOf<BuildingId>()
  expect(isBuildingId('constructor')).toBe(false)
  expect(isBuildingId('__proto__')).toBe(false)
})

test('所有可建造设备均有独立初始状态和正确的建筑分类', () => {
  for (const key of Object.keys(COSTS)) {
    if (!isBuildingId(key)) throw new Error(key)
    const b = createBuilding(key, 1)
    expect(b.type).toBe(key)
    expect(b.powered).toBe(false)
    expect(isTankBuilding(b)).toBe(['tank', 'hp_tank'].includes(key))
    expect(isContainer(b)).toBe(
      ['tank', 'hp_tank', 'pipe', 'hp_pipe', 'insulated_pipe', 'valve'].includes(key),
    )
    expect(isBelt(b)).toBe(['belt', 'insulated_belt'].includes(key))
    if (isChamber(b)) {
      b.gasesIn.o2 = 500
      b.solids.push({ type: 'coal', temp: 25 })
      const next = createBuilding(b.type, 1)
      expect(next.gasesIn).toEqual({})
      expect(next.solids).toHaveLength(0)
    }
  }
})
