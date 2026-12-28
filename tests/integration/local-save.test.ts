import { expect, test, vi } from 'vitest'
import { stepSimulation } from '@/simulation/step'
import { createGame } from '@/core/state'
import { setupStarterFactory } from '@/world/starter'
import { getBuildingAt, getObstacle, isHub, setBuildingAt } from '@/world/grid'
import { createBuilding } from '@/buildings/factory'
import { COSTS, isBuildingId } from '@/data/buildings'
import { COLS, ROWS } from '@/data/balance'
import { loadGame, saveGame } from '@/persistence/local'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { SAVE_KEY } from '@/persistence/version'
import legacy from '../fixtures/v1/factory.json?raw'

function withStorage(input: string | null = null) {
  let text = input
  const storage = {
    getItem: vi.fn(() => text),
    setItem: vi.fn((_key: string, value: string) => {
      text = value
    }),
  }
  const emit = vi.fn()
  const game = createGame({ storage, emit })
  return { game, storage, emit }
}

test('v1 原始 JSON 在原键名恢复，读档不会触发写入', () => {
  const { game, storage } = withStorage(legacy)
  expect(loadGame(game)).toBe(true)
  expect(storage.getItem).toHaveBeenCalledWith(SAVE_KEY)
  expect(storage.setItem).not.toHaveBeenCalled()
  expect(game.world.mapSeed).toBe('F-2026')
  expect(game.economy.coins).toBe(120)
  expect(getBuildingAt(game, 21, 26)?.type).toBe('belt')
  expect(game.world.envTempGrid.length).toBe(ROWS)
  expect(saveGame(game)).toBe(true)
  expect(loadGame(game)).toBe(true)
})

test('兼容旧版物品字符串、单流体管道和任务编号', () => {
  const { game } = withStorage(
    JSON.stringify({
      mapSeed: 'F-2026',
      orderIndex: 3,
      buildings: [
        { t: 'storage', x: 10, y: 10, st: { it: ['coal', { type: 'circuit', c: 37 }] } },
        { t: 'pipe', x: 11, y: 10, fl: { f: 'water', v: 2.5, c: 35 } },
      ],
    }),
  )
  expect(loadGame(game)).toBe(true)
  expect(game.progress.stageIndex).toBe(2)
  expect(getBuildingAt(game, 10, 10)).toMatchObject({
    items: [
      { type: 'coal', temp: 25 },
      { type: 'circuit', temp: 37 },
    ],
  })
  expect(getBuildingAt(game, 11, 10)).toMatchObject({ fluids: { water: 2.5 }, temp: 35 })
})

test.each([
  '{',
  '{}',
  '{"schemaVersion":2,"buildings":[]}',
  '{"buildings":[{"x":2,"y":2,"t":"constructor"}]}',
  '{"buildings":[{"x":2,"y":2,"t":"storage","st":{"it":["<invalid>"]}}]}',
  '{"buildings":[{"x":2,"y":2,"t":"miner"},{"x":2,"y":2,"t":"belt"}]}',
])('无效 JSON 不会覆盖原有进度 %s', (raw) => {
  const { game, storage } = withStorage(raw)
  setupStarterFactory(game, '当前地图')
  const state = { world: game.world, progress: game.progress, economy: game.economy }
  expect(loadGame(game)).toBe(false)
  expect(game.world).toBe(state.world)
  expect(game.progress).toBe(state.progress)
  expect(game.economy).toBe(state.economy)
  expect(saveGame(game)).toBe(false)
  expect(storage.getItem()).toBe(raw)
  expect(storage.setItem).not.toHaveBeenCalled()
})

test.each(['read', 'write'])('浏览器存储故障 %s 会提示用户，同时仍能导出可恢复的 PF 存档', async (stage) => {
  const { game, storage, emit } = withStorage()
  if (stage === 'read')
    storage.getItem.mockImplementation(() => {
      throw new DOMException('disabled', 'SecurityError')
    })
  storage.setItem.mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  expect(loadGame(game)).toBe(false)
  setupStarterFactory(game, '备份')
  expect(saveGame(game)).toBe(false)
  expect(emit).toHaveBeenCalledWith({ type: 'storage', status: stage === 'read' ? 'protected' : 'failed' })
  const code = await encodeSaveString(game)
  const restored = withStorage()
  const info = await decodeAndApplySaveString(restored.game, code)
  expect(info.saved).toBe(true)
  expect(restored.game.world.mapSeed).toBe('备份')
})

test('所有设备按相同布局在本地 JSON 和 PF 两种格式间往返', async () => {
  const { game } = withStorage()
  setupStarterFactory(game, 'F-2026')
  const pending = Object.keys(COSTS)
  for (let y = 0; y < ROWS && pending.length; y++) {
    for (let x = 0; x < COLS && pending.length; x++) {
      if (getObstacle(game, x, y) || isHub(game, x, y) || getBuildingAt(game, x, y)) continue
      const key = pending.shift()
      if (!key || !isBuildingId(key)) throw new Error('未知的设备')
      setBuildingAt(game, x, y, createBuilding(key, 2))
    }
  }
  expect(pending).toHaveLength(0)
  const layout = () => game.world.grid.flat().map((b) => b && [b.type, b.missing])
  const before = layout()
  for (let cycle = 0; cycle < 2; cycle++) {
    expect(saveGame(game)).toBe(true)
    expect(loadGame(game)).toBe(true)
    expect(layout()).toEqual(before)
    const code = await encodeSaveString(game)
    await decodeAndApplySaveString(game, code)
    expect(layout()).toEqual(before)
  }
})

test('首版工厂运行后可分别用 JSON 和 PF 继续交付，传送带在途物品不重不漏', async () => {
  const { game } = withStorage(legacy)
  expect(loadGame(game)).toBe(true)
  for (let i = 0; i < 240; i++) stepSimulation(game, 1 / 30)
  const original = game.economy.deliveredCounts.iron_ore ?? 0
  expect(original).toBeGreaterThan(0)
  const cargo = (world: typeof game.world) =>
    world.grid.flatMap((row, y) =>
      row.flatMap((b, x) => (b?.type === 'belt' && b.item ? [[x, y, b.item.type]] : [])),
    )
  const inTransit = cargo(game.world)
  expect(inTransit.length).toBeGreaterThan(0)
  const code = await encodeSaveString(game)
  expect(saveGame(game)).toBe(true)
  expect(loadGame(game)).toBe(true)
  const imported = createGame()
  await decodeAndApplySaveString(imported, code)
  for (const state of [game, imported]) {
    expect(state.economy.deliveredCounts.iron_ore).toBe(original)
    expect(cargo(state.world)).toEqual(inTransit)
    for (let i = 0; i < 120; i++) stepSimulation(state, 1 / 30)
    expect(state.economy.deliveredCounts.iron_ore).toBeGreaterThan(original)
  }
})
