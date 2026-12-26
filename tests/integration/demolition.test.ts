import { expect, test } from 'vitest'
import { getBuildingAt } from '@/world/grid'
import { demolishTargets, filterTargets, previewDemolition, targetsInBox } from '@/world/selection'
import { shell } from '@/world/space/edit'
import { atLevel } from '@/world/space/levels'
import { DOWN, UP, panelAt } from '@/world/space/geometry'
import { setAirStock } from '@/simulation/environment/air'
import { demolitionFace } from '@/world/space/surface'
import { at, build, lab, place, injectWater } from './z-helpers'

const box = { x1: 15, y1: 20, x2: 14, y2: 20 }

test('反向框选，墙体两侧只计一次，合并退款并仅保存一次', () => {
  const g = lab()
  g.runtime.creativeMode = false
  g.economy.coins = 500
  build(g, [
    ...shell(at(), 2, 1, 1),
    { action: 'panel', cell: at(1), dir: 3, material: 'copper', fitting: 'valve' },
  ])
  place(g, 0, 0, 0, 'belt')
  const items = targetsInBox(g, box)
  expect(items.panels).toHaveLength(11)
  // A box includes the confirmed storey's contents, even under its own
  // roof. Picking a single cover still selects only that cover.
  const follow = { follow: true, reveal: false }
  expect(targetsInBox(g, box, null, follow)).toEqual(items)
  const roof = panelAt(g.world.space, at(), UP)!
  expect(targetsInBox(g, box, roof, follow)).toEqual({ buildings: [], posts: [], panels: [roof] })
  const plan = previewDemolition(g, items)
  expect(plan.count).toBe(12)
  expect(g.world.space.panels.size).toBe(11)
  expect(g.economy.coins + plan.totalRefund).toBe(500)
  const saves: number[] = []
  g.emit = (e) => {
    if (e.type === 'save') saves.push(g.world.space.panels.size + Number(!!getBuildingAt(g, 14, 20)))
  }
  expect(demolishTargets(g, items, plan.signature)?.count).toBe(12)
  expect(demolishTargets(g, items, plan.signature)).toBeNull()
  expect(saves).toEqual([0])
  expect(g.economy.coins).toBe(500)
})

test('支撑按本层拆后布局判断，跨层构件和相邻设备保留', () => {
  const g = lab()
  build(g, shell(at(), 1, 1, 2))
  place(g, 0, 0, 1, 'belt')
  const onTop = atLevel(g, 1)
  const ground = targetsInBox(g, box)
  expect(ground.panels).toHaveLength(5)
  expect(demolishTargets(g, ground)).toBeNull()
  const targets = targetsInBox(onTop, box)
  expect(targets.panels).toHaveLength(5)
  const panelsOnly = filterTargets(targets, new Set(['building']))
  expect(previewDemolition(onTop, panelsOnly).error).toContain('支撑')
  expect(demolishTargets(onTop, panelsOnly)).toBeNull()
  expect(g.world.space.panels.size).toBe(10)
  expect(g.world.space.levels.has(1)).toBe(true)
  expect(demolishTargets(onTop, targets)).toEqual({ count: 6, totalRefund: 0 })
  expect(g.world.space.levels.has(1)).toBe(false)
  expect(g.world.space.panels.size).toBe(5)
  expect(panelAt(g.world.space, at(), DOWN)).toBeDefined()
})

test('含液设备拦截整批，高温泄压泄液重新确认，拆板不清空自由液体', () => {
  const g = lab()
  build(g, shell(at(), 1, 1, 1))
  const b = place(g, 1, 0, 0, 'pipe')
  if (b.type !== 'pipe') throw Error()
  const items = targetsInBox(g, box)
  const before = previewDemolition(g, items)
  b.fluids = { water: 5 }
  expect(demolishTargets(g, items)).toBeNull()
  expect(getBuildingAt(g, 15, 20)).toBe(b)
  expect(g.world.space.panels.size).toBe(6)
  b.fluids = {}
  expect(injectWater(g, at(), 250, 95, 12)).toBeCloseTo(250)
  setAirStock(g, at(), { n2: 2000 }, 105)
  const after = previewDemolition(g, items)
  expect(after.warning).toMatch(/泄压.*高温.*泄液/)
  expect(demolishTargets(g, items, before.signature)).toBeNull()
  expect(g.world.space.panels.size).toBe(6)
  expect(demolishTargets(g, items, after.signature)?.count).toBe(7)
  expect(g.world.space.liquids.get(at())?.layers[0]?.fluids.water).toBeCloseTo(250)
})

test('顶盖优先于下方设备，墙可从两侧点选，设备优先于底板', () => {
  const g = lab()
  build(g, shell(at(), 1, 1, 1))
  place(g, 0, 0, 0, 'belt')
  const pick = (x: number, fx: number) => demolitionFace(g.world, x, 20, fx, 0.5, true)
  const roof = pick(14, 0.5)
  expect(roof?.dir).toBe(UP)
  expect(demolishTargets(g, targetsInBox(g, box, roof))?.count).toBe(1)
  expect(pick(14, 0.5)).toBeUndefined()
  expect(pick(14, 0.7)?.dir).toBe(1)
  expect(pick(15, 0.27)).toBe(pick(14, 0.7))
  expect(getBuildingAt(g, 14, 20)?.type).toBe('belt')
})
