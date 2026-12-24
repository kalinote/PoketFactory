import { test, expect } from 'vitest'
import { isBelt } from '@/buildings/guards'
import { createBuilding } from '@/buildings/factory'
import { getBeltInputs } from '@/buildings/routing'
import { BELT_SPEED } from '@/data/balance'
import { finishInclines } from '@/simulation/logistics/belt'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { injectLiquid } from '@/simulation/space/liquid'
import { sampleLiquid, takeLiquid } from '@/simulation/space/matter'
import { stepSimulation } from '@/simulation/step'
import { atLevel } from '@/world/space/levels'
import { buildingAt, siteOf } from '@/world/space/geometry'
import { at, run } from './z-helpers'
import { pit, route } from './zr-helpers'
import { checkpoint } from './experiment'

const iron = () => ({ type: 'iron_ingot' as const, temp: 30, progress: 0, fromDir: 3, moved: false })
function climb(t: 'belt' | 'insulated_belt', reverse = false) {
  const g = pit(2, 1, 3)
  const path = route(g, 3, t, 'auto', reverse)
  expect(path.commit(g)).toBe(true)
  const ids = path.order!.ids
  const cells = ids.map((id) => {
    const b = buildingAt(g.world, id)
    if (!isBelt(b)) throw Error('missing belt')
    return b
  })
  return { g, ids, cells }
}
test.each(['belt', 'insulated_belt'] as const)(
  'ZR-4 %s 三段 45° 正反向均按斜长计时，重载、阻塞与恢复不丢货',
  async (t) => {
    for (const reverse of [false, true]) {
      const { g, ids, cells } = climb(t, reverse)
      const p = siteOf(ids[1]!)
      expect(getBeltInputs(atLevel(g, p.z), p.x, p.y)).toEqual([reverse ? 1 : 3])
      const item = iron()
      cells[0]!.item = item
      stepSimulation(g, 0.1)
      expect(item.progress).toBeCloseTo((0.1 * BELT_SPEED) / Math.SQRT2)
      for (let tick = 0; tick < 30 && cells[0]!.item; tick++) stepSimulation(g, 1 / 30)
      expect(cells[0]!.item).toBeNull()
      expect(cells[1]!.item).toBe(item)
      expect(item.progress).toBe(0)
      expect(item.moved).toBe(true)
      expect(item.fromDir).toBe(reverse ? 1 : 3)
      cells[3]!.item = { ...iron(), type: 'copper_ingot', progress: 1 }
      run(g, 2)
      expect(cells.map((b) => b.item?.type)).toEqual([undefined, undefined, 'iron_ingot', 'copper_ingot'])
      expect(cells[2]!.stateTag).toBe('出口堵塞')
      for (const copy of await checkpoint(g)) {
        const dest = buildingAt(copy.world, ids[3]!)
        if (!isBelt(dest)) throw Error()
        expect(dest.item?.type).toBe('copper_ingot')
        dest.item = null
        stepSimulation(copy, 1 / 30)
        expect(dest.item).toMatchObject({ type: 'iron_ingot', progress: 0, moved: true })
        const source = buildingAt(copy.world, ids[2]!)
        expect(isBelt(source) && source.item).toBeNull()
      }
    }
  },
)
test('ZR-4 坡段占用端口，平接不得透传，两个来源竞争只能接收一件', () => {
  const { g, cells, ids } = climb('belt')
  const p = siteOf(ids[1]!)
  expect(tryInsertItem(atLevel(g, p.z), p.x, p.y, 'copper_ore', 1)).toBe(false)
  const a = cells[0]!,
    b = createBuilding('belt', 2)
  if (!isBelt(b)) throw Error()
  a.item = iron()
  b.item = { ...iron(), type: 'copper_ingot' }
  finishInclines(
    g,
    [
      { from: a, to: ids[1]! },
      { from: b, to: ids[1]! },
    ],
    1 / 30,
  )
  expect(cells[1]!.item?.type).toBe('iron_ingot')
  expect(a.item).toBeNull()
  expect(b.item?.type).toBe('copper_ingot')
})
test.each(['belt', 'insulated_belt'] as const)('ZR-4 %s 涨水、落水、架空和隧道隔热', (t) => {
  const g = pit(1, 1),
    path = route(g, 2, t, 'bed')
  expect(path.commit(g)).toBe(true)
  const id = at(1, 0, -1)
  const b = buildingAt(g.world, id)
  if (!isBelt(b)) throw Error()
  const item = { ...iron(), temp: 200 }
  b.item = item
  injectLiquid(g, id, { water: 450 }, 25, 10)
  run(g, 0.2)
  if (t === 'belt') {
    expect(b.item).toBe(item)
    expect(item.progress).toBe(0)
    expect(b.stateTag).toBe('轨面浸液')
    b.item = null
    expect(tryInsertItem(atLevel(g, -1), 15, 20, 'iron_ingot', 0)).toBe(false)
    b.item = item
    takeLiquid(g, id, sampleLiquid(g.world.space, id)!, 450)
    run(g, 0.2)
    expect(item.progress).toBeGreaterThan(0)
    expect(item.temp).toBeLessThan(200)
  } else {
    expect(item.progress).toBeGreaterThan(0)
    expect(item.temp).toBe(200)
  }
  const fly = pit(1)
  injectLiquid(fly, at(1, 0, -2), { water: 700 }, 25, 10)
  expect(route(fly, 2, t).commit(fly)).toBe(true)
  const over = buildingAt(fly.world, at(1))
  if (!isBelt(over)) throw Error()
  over.item = iron()
  stepSimulation(fly, 0.1)
  expect(over.item.progress).toBeGreaterThan(0)
})
