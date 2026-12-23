import { expect, test } from 'vitest'
import { P_ATM_BAR } from '@/data/balance'
import { shell, type FaceEdit } from '@/world/space/edit'
import { traceRegion } from '@/world/space/links'
import { adjacent, FACES, UP } from '@/world/space/geometry'
import { readAir } from '@/simulation/environment/air'
import { surface } from '@/simulation/space/liquid'
import { injectWater } from './z-helpers'
import { checkpoint } from './experiment'
import { measureLab, at, build, feed, lab, settle, sumWater } from './z-helpers'
import type { GameState } from '@/core/types/game'

const vent = (opening: number): FaceEdit => ({
  action: 'panel',
  cell: at(1, 1, 3),
  dir: UP,
  material: 'iron',
  fitting: 'valve',
  opening,
})
function rectangle(opening: number) {
  const g = lab()
  build(g, [...shell(at(), 3, 3, 4), vent(opening)])
  expect(g.world.space.panels.size).toBe(66)
  return g
}
function check(g: GameState, ids: number[], liters: number, pressure: number) {
  const gas = ids.map((id) => readAir(g, id))
  const top = gas.find((a) => a.volumeL > 900)!
  measureLab('B', {
    plates: g.world.space.panels.size,
    water: sumWater(g, ids),
    abs: top.pressure,
    ref: pressure,
    depth: surface(g, at()).depth,
  })
  expect(Math.abs(sumWater(g, ids) - liters)).toBeLessThan(0.001)
  expect(gas.reduce((n, a) => n + a.volumeL, 0)).toBeCloseTo(36000 - liters, 4)
  for (const p of gas.filter((a) => a.volumeL > 1).map((a) => a.pressure))
    expect(Math.abs(p / pressure - 1)).toBeLessThan(0.01)
  for (const id of ids.filter((id) => id < at(0, 0, 1)))
    expect(Math.abs(surface(g, id).depth - liters / 9000)).toBeLessThan(0.02)
  return gas.reduce((n, a) => n + a.amountSL, 0)
}

test('B1、B5 仅靠顶阀换气，破侧板排至开口，修复后留水', { timeout: 120000 }, () => {
  const g = rectangle(0)
  const ids = traceRegion(g.world, at()).cells
  build(g, [vent(1)])
  feed(g, at(), 27000)
  settle(g, 130)
  const left = check(g, ids, 27000, P_ATM_BAR)
  expect(Math.abs(left - 9000)).toBeLessThan(90)
  const atm = g.world.atmosphere
  const total = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0)
  expect(total(atm.exported) - total(atm.imported)).toBeGreaterThan(26000)
  const hole = at(2, 1, 2)
  const tray = shell(at(3), 3, 3, 3).filter((p) => p.dir !== UP && p.dir !== 3)
  build(g, [...tray, { action: 'remove', cell: hole, dir: 1 }])
  settle(g, 132)
  const residual = sumWater(g, ids)
  measureLab('B5', { residual })
  expect(Math.abs(residual - 18000)).toBeLessThan(20)
  expect(sumWater(g)).toBeCloseTo(27000, 3)
  build(g, [{ action: 'panel', cell: hole, dir: 1, fitting: 'wall', material: 'iron' }])
  feed(g, at(), 500)
  settle(g, 10)
  expect(sumWater(g, ids)).toBeCloseTo(residual + 500, 4)
})

test(
  'B2 密闭注水达到两倍、四倍绝压，低压头停流，B3 开阀逐渐泄压，拆顶不漏水',
  { timeout: 120000 },
  async () => {
    const g = rectangle(0)
    const ids = traceRegion(g.world, at()).cells
    feed(g, at(), 18000)
    settle(g, 50)
    expect(check(g, ids, 18000, 2 * P_ATM_BAR)).toBeCloseTo(36000, 3)
    expect(injectWater(g, at(), 1, 25, 2.1)).toBe(0)
    const [vented, open] = await checkpoint(g)
    const p = readAir(vented, vent(1).cell)
    build(vented, [vent(1)])
    settle(vented, 0.21)
    const q = readAir(vented, vent(1).cell)
    measureLab('B3', { before: p.pressure, after: q.pressure })
    expect(q.pressure).toBeLessThan(p.pressure)
    expect(q.pressure).toBeGreaterThan(P_ATM_BAR)
    expect(q.fractions.n2).toBeCloseTo(p.fractions.n2!, 6)
    build(open, [{ action: 'remove', cell: vent(1).cell, dir: UP }])
    settle(open, 210)
    check(open, ids, 18000, P_ATM_BAR)
    feed(g, at(), 9000)
    settle(g, 130)
    expect(check(g, ids, 27000, 4 * P_ATM_BAR)).toBeCloseTo(36000, 3)
  },
)

test('B6 九列不规则截面与等容方罐达到同一平衡压力', { timeout: 120000 }, () => {
  const g = lab()
  const ids = new Set<number>()
  for (let x = 0; x < 5; x++)
    for (let y = 0; y < 2; y++) if (x !== 4 || y !== 1) for (let z = 0; z < 4; z++) ids.add(at(x, y, z))
  const plates: FaceEdit[] = []
  for (const cell of ids)
    for (const dir of FACES)
      if (!ids.has(adjacent(g.world.space, cell, dir)))
        plates.push({ action: 'panel', cell, dir, material: 'copper', fitting: 'wall' })
  build(g, plates)
  expect(traceRegion(g.world, at()).capacity).toBe(36000)
  feed(g, at(), 18000)
  settle(g, 80)
  expect(check(g, [...ids], 18000, 2 * P_ATM_BAR)).toBeCloseTo(36000, 3)
})

test('B2 减半步长重测半罐静压，稳定后五秒内液面不漂移', { timeout: 120000 }, () => {
  const g = rectangle(0)
  const ids = traceRegion(g.world, at()).cells
  feed(g, at(), 18000, 300, 1 / 60)
  settle(g, 70, 1 / 60)
  expect(check(g, ids, 18000, 2 * P_ATM_BAR)).toBeCloseTo(36000, 3)
  const bases = ids.filter((id) => id < at(0, 0, 1))
  const ref = bases.map((id) => surface(g, id).depth)
  settle(g, 5, 1 / 60)
  for (const [i, id] of bases.entries()) expect(Math.abs(surface(g, id).depth - ref[i]!)).toBeLessThan(0.001)
})
