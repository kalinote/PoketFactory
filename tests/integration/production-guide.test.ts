import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import type { GameEvent } from '@/core/types/game'
import { createBuilding } from '@/buildings/factory'
import { makeEmptyGrid, keyOf } from '@/world/grid'
import { MINER_TIME } from '@/data/balance'
import { stepMiner } from '@/simulation/production/miner'
import { GUIDE_RECIPES } from '@/ui/guide/recipeCatalog'
import { productionTree, recipesFor } from '@/ui/guide/tree'
import { incomeBars, recordIncome } from '@/ui/income'

function recipe(id: string) {
  const r = GUIDE_RECIPES.find((r) => r.id === id)
  if (!r) throw new Error(id)
  return r
}

test('智能核心按批次合并重复子树的矿石与供气量', () => {
  const plan = productionTree(recipe('core'), 5)
  expect(plan.solids).toEqual({ iron_ore: 15, copper_ore: 5 })
  expect(plan.fluids).toEqual({ co: 6450, o2: 1550 })
  expect(plan.root?.inputs).toHaveLength(2)
})
test('替代炼铁路线独立展开，百科关联副产物及电解', () => {
  const route = productionTree(recipe('rxn_iron_h2_reduction'), 10)
  expect(route.fluids).toEqual({ h2: 4300 })
  expect(productionTree(recipe('iron_ingot')).fluids).toEqual({ co: 430 })
  expect(recipesFor('feo', false)).toContain(recipe('copper_ingot'))
  expect(recipesFor('water', true)).toContain(recipe('rxn_electrolysis'))
  expect(new Set(GUIDE_RECIPES.map((r) => r.id)).size).toBe(GUIDE_RECIPES.length)
})
test('收入按游戏秒合并，窗口以外的交付不再计入', () => {
  const log: { time: number; amount: number }[] = []
  recordIncome(log, 0, 500)
  recordIncome(log, 1, 1)
  recordIncome(log, 55, 2)
  recordIncome(log, 56, 3)
  recordIncome(log, 60, 4)
  recordIncome(log, 60, 5)
  expect(log).toHaveLength(4)
  expect(incomeBars(log, 60)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 12])
  expect(incomeBars(log, 120).every((v) => !v)).toBe(true)
})
test('采矿完成时发出一次反馈，断电和出口堵塞时不重复', () => {
  const events: GameEvent[] = []
  const game = createGame({ emit: (e) => events.push(e) })
  game.world.grid = makeEmptyGrid()
  game.world.ores[keyOf(2, 2)] = 'iron_ore'
  const miner = createBuilding('miner', 1)
  miner.powered = false
  stepMiner(game, 2, 2, miner, MINER_TIME)
  expect(events).toHaveLength(0)
  miner.powered = true
  miner.powerRatio = 1
  stepMiner(game, 2, 2, miner, MINER_TIME)
  stepMiner(game, 2, 2, miner, MINER_TIME)
  expect(events.filter((e) => e.type === 'produced')).toEqual([
    expect.objectContaining({ station: 'miner', x: 2, y: 2 }),
  ])
})
