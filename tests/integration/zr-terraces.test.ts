import { expect, test } from 'vitest'
import { buildingAt, heightOf } from '@/world/space/geometry'
import { unsupported } from '@/world/space/support'
import { addLiquid } from '@/simulation/space/matter'
import { wallReading } from '@/simulation/thermal/immersion'
import { checkpoint } from './experiment'
import { at, build, sumWater } from './z-helpers'
import { pit, route } from './zr-helpers'

function terraces(depths: number[]) {
  const g = pit(0)
  build(
    g,
    depths.flatMap((depth, x) =>
      Array.from({ length: depth }, (_, i) => ({ action: 'dig' as const, cell: at(x, 0, -i - 1) })),
    ),
  )
  g.runtime.creativeMode = false
  g.economy.coins = 500
  return g
}

test.each(['pipe', 'hp_pipe', 'insulated_pipe', 'heat_pipe'] as const)(
  '%s 贴底时分别平跨两条单格沟，保留水量和台阶承重',
  async (tool) => {
    const g = terraces([0, 0, 1, 2, 1, 3, 1, 0, 0])
    for (const [x, d] of [
      [2, 1],
      [3, 2],
      [4, 1],
      [5, 3],
      [6, 1],
    ] as const)
      for (let i = 1; i <= d; i++) addLiquid(g.world.space, at(x, 0, -i), { water: 1000 }, 20)
    const expected = [0, 0, -1, -1, -1, -1, -1, 0, 0].map((z, x) => at(x, 0, z))
    const p = route(g, 8, tool, 'bed')
    expect(p.reason(g)).toBe('')
    expect(p.order!.ids).toEqual(expected)
    expect(p.order!.posts.size).toBe(0)
    expect(p.order!.edges.length).toBe(2)
    if (tool === 'pipe') expect(p.cost).toBe(36)
    expect(route(g, 8, tool, 'bed', true).order!.ids.reverse()).toEqual(expected)
    const undo = p.commitWithUndo(g)
    expect(undo).toBeTypeOf('function')
    for (const copy of [g, ...(await checkpoint(g))]) {
      expect(unsupported(copy.world)).toBeNull()
      expect(sumWater(copy)).toBeCloseTo(8000)
      for (const id of expected) expect(buildingAt(copy.world, id)?.type).toBe(tool)
      for (const x of [3, 5]) {
        expect(buildingAt(copy.world, at(x, 0, -2))).toBeFalsy()
        expect(wallReading(copy.world, at(x, 0, -1)).wet).toBeCloseTo(1)
      }
    }
    expect(undo!()).toBe(true)
    expect(g.economy.coins).toBe(500)
  },
)

test.each([1, 2, 3, 4, 5])('下层空跨宽 %i 格，按台阶间的实际水平步数决定是否下潜', (width) => {
  const g = terraces([0, 1, ...Array<number>(width).fill(2), 1, 0])
  const p = route(g, width + 3, 'pipe', 'bed')
  expect(p.reason(g)).toBe('')
  expect(p.order!.ids.map(heightOf)).toEqual([
    0,
    -1,
    ...Array<number>(width).fill(width < 4 ? -1 : -2),
    -1,
    0,
  ])
  expect(p.commit(g)).toBe(true)
  expect(unsupported(g.world)).toBeNull()
})

test('多级台阶取最高可跨层，宽段仍下潜，深槽终点不抬起', () => {
  const g = terraces([0, 1, 4, 6, 4, 1, 0])
  const p = route(g, 6, 'pipe', 'bed')
  expect(p.order!.ids.map(heightOf)).toEqual([0, -1, -1, -1, -1, -1, 0])
  expect(route(g, 3, 'pipe', 'bed').order!.ids.at(-1)).toBe(at(3, 0, -6))
  const wide = terraces([0, 1, 2, 3, 2, 3, 2, 1, 0])
  expect(route(wide, 8, 'pipe', 'bed').order!.ids.map(heightOf)).toEqual([0, -1, -2, -2, -2, -2, -2, -1, 0])
})

test('同层遇到封墙保留原有下潜通路，不能直接穿过', () => {
  const g = terraces([0, 1, 2, 2, 1, 0])
  build(g, [{ action: 'panel', cell: at(2, 0, -1), dir: 1, material: 'iron', fitting: 'wall' }])
  const p = route(g, 5, 'pipe', 'bed')
  expect(p.order!.ids.map(heightOf)).toEqual([0, -1, -2, -2, -1, 0])
  expect(p.commit(g)).toBe(true)
})
