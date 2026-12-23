import { expect, test } from 'vitest'
import { cellId, heightOf, liquidAt } from '@/world/space/geometry'
import { readAir } from '@/simulation/environment/air'
import { stepMedia } from '@/simulation/environment/media'
import { stepLiquids, surface } from '@/simulation/space/liquid'
import { injectWater } from './z-helpers'
import { shell, type Edit } from '@/world/space/edit'
import { checkpoint } from './experiment'
import {
  waterEquivalent,
  evaporatedWater,
  measureLab,
  at,
  build,
  feed,
  lab,
  place,
  pool,
  run,
  settle,
  sumWater,
} from './z-helpers'

const cut = (cells: number[]): Edit[] => cells.map((cell) => ({ action: 'dig', cell }))
const half = () => {
  const g = lab()
  build(g, cut(pool()))
  feed(g, at(1, 1), 7500, 600)
  settle(g, 24)
  return g
}

test('A1 地表放水落入 L 形坑，稳定水深 1.5，无穷水边界与人工池分开', async () => {
  const g = half()
  const values = pool().map((id) => liquidAt(g.world.space, id))
  measureLab('A1', {
    water: sumWater(g),
    min: Math.min(...values),
    max: Math.max(...values),
    depth: surface(g, at(0, 0, -2)).depth,
  })
  expect(sumWater(g)).toBeCloseTo(7500, 5)
  for (const [i, id] of pool().entries())
    expect(Math.abs(values[i]! - (heightOf(id) === -1 ? 500 : 1000))).toBeLessThan(10)
  for (const restored of await checkpoint(g)) {
    settle(restored, 5)
    expect(sumWater(restored)).toBeCloseTo(7500, 5)
    expect(restored.world.space.ledger.lakeIn).toBe(0)
    expect(surface(restored, at(0, 0, -2)).depth).toBeCloseTo(1.5, 2)
    for (const [i, id] of pool().entries())
      expect(Math.abs(liquidAt(restored.world.space, id) - values[i]!)).toBeLessThan(1)
  }
})

test('A2 在坑口开低堰，11 V 中池内 10 V，池外 1 V', () => {
  const g = half()
  const ring = shell(at(), 3, 2, 1).filter((p) => p.dir < 4 && !(p.dir === 1 && p.cell === at(2)))
  const trench = []
  for (let i = 3; i < 7; i++) trench.push(at(i, 0, -1), at(i, 0, -2))
  build(g, [
    ...cut(trench),
    ...ring,
    ...[-2, -1].map((z) => ({
      action: 'panel' as const,
      cell: at(2, 0, z),
      dir: 1 as const,
      material: 'iron' as const,
      fitting: 'wall' as const,
    })),
  ])
  settle(g, 12)
  feed(g, at(1, 1), 3500, 240)
  settle(g, 60)
  const inside = sumWater(g, pool())
  measureLab('A2', { inside, spill: sumWater(g) - inside, trench: sumWater(g, trench) })
  expect(sumWater(g)).toBeCloseTo(11000, 4)
  expect(Math.abs(inside - 10000)).toBeLessThan(20)
  expect(Math.abs(sumWater(g) - inside - 1000)).toBeLessThan(20)
  expect(sumWater(g, trench)).toBeGreaterThan(800)
})

test('A3 孔位高于水面不漏水，中口留一层，底口排空', () => {
  const g = half()
  const drain = []
  for (let i = 3; i < 8; i++) for (let z = -4; z <= -1; z++) drain.push(at(i, 0, z))
  const wall: Edit[] = [-2, -1].map((z) => ({
    action: 'panel',
    cell: at(2, 0, z),
    dir: 1,
    material: 'iron',
    fitting: 'wall',
  }))
  build(g, [...wall, ...cut(drain)])
  settle(g, 105)
  build(g, [{ action: 'panel', cell: at(2, 0, -1), dir: 1, material: 'iron', fitting: 'valve', height: 0.9 }])
  settle(g, 40)
  expect(Math.abs(readAir(g, at(3, 0, -1)).pressure - readAir(g, at(2, 0, -1)).pressure)).toBeLessThan(0.001)
  const high = sumWater(g, pool())
  expect(high).toBeCloseTo(7500, 3)
  build(g, [{ action: 'remove', cell: at(2, 0, -1), dir: 1 }])
  settle(g, 65)
  const mid = sumWater(g, pool())
  expect(Math.abs(mid - 5000)).toBeLessThan(20)
  build(g, [{ action: 'remove', cell: at(2, 0, -2), dir: 1 }])
  settle(g, 100)
  measureLab('A3', { high, mid, bottom: sumWater(g, pool()) })
  expect(sumWater(g, pool())).toBeLessThan(20)
  expect(sumWater(g)).toBeCloseTo(7500, 4)
})

test('A4 底部连通两池，水位平衡，交换顺序和时间步长不影响总量', async () => {
  const g = half()
  build(g, [
    ...cut(pool(3)),
    ...[-2, -1].map((z) => ({
      action: 'panel' as const,
      cell: at(2, 0, z),
      dir: 1 as const,
      material: 'iron' as const,
      fitting: 'wall' as const,
    })),
  ])
  settle(g, 20)
  build(g, [{ action: 'remove', cell: at(2, 0, -2), dir: 1 }])
  const [other] = await checkpoint(g)
  other.world.space.liquids = new Map([...other.world.space.liquids].reverse())
  for (const [game, dt] of [
    [g, 1 / 30],
    [other, 1 / 60],
  ] as const) {
    settle(game, 105, dt)
    measureLab('A4', { hz: 1 / dt, left: sumWater(game, pool()), right: sumWater(game, pool(3)) })
    expect(sumWater(game)).toBeCloseTo(7500, 4)
    for (const dx of [0, 3]) {
      expect(Math.abs(sumWater(game, pool(dx)) - 3750)).toBeLessThan(20)
      for (const id of pool(dx))
        if (heightOf(id) === -2) expect(liquidAt(game.world.space, id)).toBeCloseTo(750, -1)
    }
  }
})

test('A5 五台有电泵抽干原池，穿板计量，停流 60 秒不回填，补水恢复', { timeout: 120000 }, () => {
  const g = half()
  const pumps = [
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 1],
    [1, 1],
  ] as const
  const tanks = pumps.map(([x, y]) => [x, y ? 2 : -1] as const)
  const grid = [
    [1, -2],
    [0, -2],
    [2, -2],
    [1, -3],
  ] as const
  build(g, [
    ...cut([...tanks, ...grid].map(([x, y]) => at(x, y, -2))),
    ...pumps.map(([x, y]): Edit => ({
      action: 'panel',
      cell: at(x, y, -2),
      dir: y ? 2 : 0,
      material: 'iron',
      fitting: 'pipe',
    })),
  ])
  const motors = pumps.map(([x, y]) => place(g, x, y, -2, 'pump', y ? 2 : 0))
  const receivers = tanks.map(([x, y]) => place(g, x, y, -2, 'tank'))
  const delivered = () =>
    receivers.reduce((n, r) => n + (r.type === 'tank' ? waterEquivalent(r.fluids) : 0), 0)
  run(g, 1)
  expect(delivered()).toBe(0)
  grid.forEach(([x, y], i) => place(g, x, y, -2, i ? 'solar' : 'terminal'))
  run(g, 45)
  expect(delivered() + evaporatedWater(g)).toBeCloseTo(7500, 4)
  expect(sumWater(g)).toBeLessThan(1e-6)
  for (const motor of motors) {
    expect(motor.powered).toBe(true)
    expect(motor.stateTag).toMatch(/缺液/)
  }
  run(g, 60)
  expect(sumWater(g)).toBe(0)
  expect(g.world.space.ledger.lakeIn).toBe(0)
  expect(injectWater(g, at(0, 0, -2), 30, 21, 5)).toBe(30)
  run(g, 3)
  measureLab('A5', { delivered: delivered(), left: sumWater(g), lake: g.world.space.ledger.lakeIn })
  expect(delivered() + evaporatedWater(g)).toBeCloseTo(7530, 4)
  expect(g.world.space.ledger.pipeOut).toBeCloseTo(7530)
})

test('挖通湖岸获得可计量补水，封住后停止，水层不复用上空气体编码', () => {
  const g = lab(),
    w = g.world,
    shore = cellId(12, 2, -1)
  build(g, cut([shore]))
  expect(readAir(g, shore).amountSL).toBe(0)
  settle(g, 4)
  expect(w.space.ledger.lakeIn).toBeGreaterThan(0)
  build(g, [{ action: 'panel', cell: shore, dir: 1, material: 'iron', fitting: 'wall' }])
  const before = w.space.ledger.lakeIn
  for (let i = 0; i < 600; i++) {
    stepLiquids(g, 1 / 30)
    stepMedia(g, 1 / 30)
  }
  expect(w.space.ledger.lakeIn).toBe(before)
})
