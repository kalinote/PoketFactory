import { expect, test } from 'vitest'
import { at, build, place } from './z-helpers'
import { pit, route } from './zr-helpers'
import { buildingAt, heightOf } from '@/world/space/geometry'
import { switchJointPort, turnBuilding } from '@/world/space/reconfigure'
import { unsupported } from '@/world/space/support'
import { placeAt, demolishAt } from '@/world/placement'
import { atLevel } from '@/world/space/levels'
import { checkpoint } from './experiment'
import { injectLiquid } from '@/simulation/space/liquid'
import { RoutePlan } from '@/world/plan'

test('ZR-7 岸边设备可作为独立落脚点，断口、转向与拆除须复核悬挑', async () => {
  const g = pit(7)
  build(g, [{ action: 'dig', cell: at(0, 0, -1) }])
  injectLiquid(g, at(0, 0, -1), { water: 800 }, 25, 10)
  const pump = place(g, 0, 0, 0, 'pump', 1)
  const line = route(g, 4)
  expect(line.reason(g)).toBe('')
  expect(line.order?.posts.size).toBe(0)
  expect(line.commit(g)).toBe(true)
  expect(turnBuilding(g, pump)).toBe(false)
  expect(pump.dir).toBe(1)
  expect(demolishAt(g, 14, 20)).toBe(false)
  const first = buildingAt(g.world, at(1))!
  expect(switchJointPort(g, first, 3, null, false)).toBe(false)
  build(g, [{ action: 'post', cell: at(4) }])
  expect(turnBuilding(g, pump)).toBe(true)
  expect(switchJointPort(g, first, 3, null, false)).toBe(true)
  for (const copy of await checkpoint(g)) expect(unsupported(copy.world)).toBeNull()
})
test('ZR-7 手工从自由端接上第二岸必须满足完整跨度，平行断开的管不借力', () => {
  const g = pit(4)
  for (let i = 0; i <= 4; i++) place(g, i, 0, 0, 'pipe')
  expect(placeAt(g, 19, 20, 'pipe', 1)).toBe(false)
  build(g, [{ action: 'post', cell: at(2) }])
  expect(placeAt(g, 19, 20, 'pipe', 1)).toBe(true)
  const side = place(g, 1, 1, 0, 'pipe')
  const middle = buildingAt(g.world, at(1))!
  expect(switchJointPort(g, middle, 3, null, false)).toBe(true)
  expect(switchJointPort(g, middle, 1, null, false)).toBe(true)
  expect(switchJointPort(g, side, 0, null, false)).toBe(false)
  expect(unsupported(g.world)).toBeNull()
})
test('ZR-7 从高台伸出悬挑保持起始标高，切终点层重算并撤销', () => {
  const g = pit(7, 2, 3)
  const p = new RoutePlan(g, 'hp_pipe')
  p.add({ x: 22, y: 20 }, { x: 18, y: 20 })
  expect(p.order?.ids.map(heightOf)).toEqual([3, 3, 3, 3, 3])
  p.setEndLevel(1)
  expect(p.order?.ids.map(heightOf)).toEqual([3, 3, 2, 2, 1])
  const view = atLevel(g, 1)
  const undo = p.commitWithUndo(view)
  expect(undo).toBeTypeOf('function')
  expect(buildingAt(g.world, at(4, 0, 1))?.type).toBe('hp_pipe')
  expect(undo?.()).toBe(true)
  expect(g.world.space.levels.size).toBe(0)
})
test('ZR-7 贴底先检查上方挡路设备，不能穿透机器或偷接地下接口', () => {
  const g = pit(4, 3)
  build(g, [{ action: 'post', cell: at(2) }])
  place(g, 2, 0, 0, 'pipe')
  expect(route(g, 5, 'hp_pipe', 'bed').commit(g)).toBe(false)
  const other = pit(4, 2)
  place(other, 5, 0, 0, 'hp_tank')
  expect(route(other, 5, 'pipe').reason(other)).toContain('压力等级')
  expect(route(other, 5, 'hp_pipe').commit(other)).toBe(true)
})
test('ZR-7 架桥前若已有货物或预览期间有货物进入，取消整单', () => {
  for (const before of [true, false]) {
    const g = pit(2)
    const belt = place(g, 2, 2, 0, 'belt', 2)
    if (belt.type !== 'belt') throw Error()
    const load = () => {
      belt.item = { type: 'copper_ore', temp: 25, fromDir: 0, progress: 0.4, moved: false }
    }
    if (before) load()
    const p = new RoutePlan(g, 'belt')
    p.add({ x: 14, y: 22 }, { x: 18, y: 22 })
    if (!before) load()
    expect(p.commit(g)).toBe(false)
    expect(buildingAt(g.world, at(0, 2))).toBeNull()
    expect(belt.item?.type).toBe('copper_ore')
  }
})

test.each([false, true])('ZR-7 分段续铺沿用已消耗的悬挑长度，反向拖动 %s', (reverse) => {
  const g = pit(8)
  g.runtime.creativeMode = false
  g.economy.coins = 200
  const segment = (from: number, to: number) => {
    const line = new RoutePlan(g, 'pipe')
    const start = { x: 14 + from, y: 20 },
      end = { x: 14 + to, y: 20 }
    line.add(reverse ? end : start, reverse ? start : end)
    return line
  }
  for (const [from, to] of [
    [0, 2],
    [2, 4],
  ] as const) {
    const p = segment(from, to)
    expect(p.order?.posts.size).toBe(0)
    expect(p.commit(g)).toBe(true)
  }
  const end = segment(4, 5)
  expect([...end.order!.posts.keys()]).toEqual([at(4)])
  expect(end.commit(g)).toBe(true)
  expect(g.economy.coins).toBe(200 - 6 * 4 - 7)
  expect(unsupported(g.world)).toBeNull()
})

test('ZR-7 隔热管接普通管时打通所选接口，撤销恢复掩码并保留存量', () => {
  const g = pit(4)
  const b = place(g, 5, 0, 0, 'pipe')
  if (b.type !== 'pipe') throw Error()
  b.closedMask = 15
  b.fluids = { water: 10 }
  const p = route(g, 5, 'insulated_pipe')
  expect(p.reason(g)).toBe('')
  const undo = p.commitWithUndo(g)
  expect(b.closedMask).toBe(7)
  expect(b.fluids.water).toBe(10)
  expect(undo?.()).toBe(true)
  expect(b.closedMask).toBe(15)
  expect(b.fluids.water).toBe(10)
})
