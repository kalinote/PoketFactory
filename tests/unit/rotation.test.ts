import { expect, it } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { rotateBuilding } from '@/buildings/rotation'
import { COSTS, isBuildingId } from '@/data/buildings'

it('向右旋转时气体分离阀的筛选、出口掩码和旧方向同步移动', () => {
  const b = createBuilding('gas_sep', 0)
  b.pureOutDir = 0
  b.wasteOutDir = 2
  b.outMask = 5
  b.closedMask = 8
  b.portFilters = { 0: ['h2'] }
  rotateBuilding(b)
  expect(b).toMatchObject({
    dir: 1,
    pureOutDir: 1,
    wasteOutDir: 3,
    outMask: 10,
    closedMask: 1,
    portFilters: { 1: ['h2'] },
  })
})
it('旋转四次后保留初始方向和所有端口状态', () => {
  for (const id of Object.keys(COSTS).filter(isBuildingId)) {
    const building = createBuilding(id, 1)
    const initial = structuredClone(building)
    for (let i = 0; i < 4; i++) rotateBuilding(building)
    expect(building, id).toEqual(initial)
  }
})
