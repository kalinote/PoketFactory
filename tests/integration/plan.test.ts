import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import { getBuildingAt, makeEmptyGrid } from '@/world/grid'
import { placeAt } from '@/world/placement'
import { RoutePlan } from '@/world/plan'

function emptyMap() {
  const game = createGame()
  game.world.grid = makeEmptyGrid()
  game.economy.coins = 100
  return game
}
const start = { x: 1, y: 1 },
  end = { x: 4, y: 1 }

test('路线预览隔离转向、架桥和费用，确认时保留预览期间的收入', () => {
  const game = emptyMap()
  placeAt(game, 2, 1, 'belt', 2, false)
  const balance = game.economy.coins
  const route = new RoutePlan(game, 'belt')
  route.add(start, { x: 2, y: 1 })
  expect(getBuildingAt(route.preview, 2, 1)?.type).toBe('belt')
  route.add({ x: 2, y: 1 }, end)
  expect(getBuildingAt(route.preview, 2, 1)?.type).toBe('bridge')
  expect(getBuildingAt(game, 2, 1)?.type).toBe('belt')
  expect(game.economy.coins).toBe(balance)
  expect(getBuildingAt(game, 1, 1)).toBeNull()
  game.economy.coins += 10
  expect(route.commit(game)).toBe(true)
  expect(game.economy.coins).toBe(balance + 10 - route.cost)
  expect(getBuildingAt(game, 2, 1)?.type).toBe('bridge')
})
test('资金不足或途经障碍时整段取消', () => {
  const game = emptyMap()
  game.economy.coins = 3
  const belt = new RoutePlan(game, 'belt')
  belt.add(start, end)
  expect(belt.cost).toBe(8)
  expect(belt.reason(game)).toBe('金币不足')
  expect(belt.commit(game)).toBe(false)
  expect(game.economy.coins).toBe(3)
  game.economy.coins = 100
  game.world.obstacles['3,1'] = 'rock'
  const pipe = new RoutePlan(game, 'pipe')
  pipe.add(start, end)
  expect(pipe.reason(game)).toBe('路线受阻')
  expect(pipe.commit(game)).toBe(false)
  expect(game.economy.coins).toBe(100)
  expect(game.world.grid.flat().every((b) => !b)).toBe(true)
})
test('只撤销全新且空载的线路，不回滚期间的收入', () => {
  const game = emptyMap()
  const route = new RoutePlan(game, 'belt')
  route.add(start, end)
  const undo = route.commitWithUndo(game)
  game.economy.coins += 5
  expect(undo?.()).toBe(true)
  expect(game.economy.coins).toBe(105)
  expect(undo?.()).toBe(false)
  const next = new RoutePlan(game, 'pipe')
  next.add(start, end)
  const undoPipe = next.commitWithUndo(game)
  const pipe = getBuildingAt(game, 3, 1)
  if (pipe?.type !== 'pipe') throw Error('线路未铺设')
  pipe.fluids.water = 1
  expect(undoPipe?.()).toBe(false)
  expect(getBuildingAt(game, 3, 1)).toBe(pipe)
})
