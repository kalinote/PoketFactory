import { expect, test, vi } from 'vitest'
import { createGame } from '@/core/state'
import { setupStarterFactory } from '@/world/starter'
import { decodeAndApplySaveString, decodeBody } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { crc8, decodeEnvelope, toBase64Url } from '@/persistence/codec/envelope'
import { PF_VERSION, SAVE_KEY, SAVE_VERSION } from '@/persistence/version'
import { BitReader, BitWriter } from '@/persistence/codec/bits'
import {
  BTYPE_LIST,
  FLUID_LIST,
  ITEM_LIST,
  PERK_LIST,
  RULE_LIST,
  SUBSTANCE_LIST,
  FORM_LIST,
} from '@/persistence/codec/tables'
import { COSTS } from '@/data/buildings'
import { ITEMS } from '@/data/items'
import { FLUIDS } from '@/data/fluids'
import { ENG_PERKS } from '@/data/stages'
import { EMERGENT_RULES } from '@/data/reactions'
import { SUBSTANCES, FORMS } from '@/data/substances'
import factory from '../fixtures/v1/factory.txt?raw'
import seed21 from '../fixtures/v1/seed-21.txt?raw'
import seed22 from '../fixtures/v1/seed-22.txt?raw'
import seed24 from '../fixtures/v1/seed-24.txt?raw'

function uncompressed(body: Uint8Array, version = PF_VERSION) {
  const bytes = new Uint8Array(body.length + 2)
  bytes[0] = version << 1
  bytes.set(body, 1)
  bytes[bytes.length - 1] = crc8(bytes.subarray(0, -1))
  return 'PF' + toBase64Url(bytes)
}

test.each([
  ['F-2026', factory],
  ['铁'.repeat(21), seed21],
  ['铁'.repeat(22), seed22],
  ['铁'.repeat(24), seed24],
])('历史 PF 存档恢复完整地图和布局，种子 %s', async (seed, code) => {
  const storage = { getItem: () => null, setItem: vi.fn() }
  const game = createGame({ storage })
  const expected = createGame()
  setupStarterFactory(expected, seed)
  const info = await decodeAndApplySaveString(game, code)
  expect(info).toMatchObject({ seed, version: 1 })
  expect(storage.setItem).toHaveBeenCalledWith(SAVE_KEY, expect.any(String))
  expect(game.world.ores).toEqual(expected.world.ores)
  expect(game.world.obstacles).toEqual(expected.world.obstacles)
  expect(game.world.grid.flat().map((b) => b?.type)).toEqual(expected.world.grid.flat().map((b) => b?.type))
  const reencoded = await encodeSaveString(game)
  expect(await decodeEnvelope(reencoded)).toEqual(await decodeEnvelope(code))
})

test('末尾的任务字段缺失或损坏时，不提交候选状态，也不刷新界面', async () => {
  const storage = { getItem: () => null, setItem: vi.fn() }
  const emit = vi.fn()
  const game = createGame({ storage, emit })
  setupStarterFactory(game, '原有工厂')
  game.economy.coins = 4701
  game.progress.stageProg = { s1_ore: 3 }
  game.runtime.paused = true
  const originalGrid = game.world.grid
  const snapshot = structuredClone({
    world: game.world,
    economy: game.economy,
    progress: game.progress,
    runtime: game.runtime,
  })
  const body = await decodeEnvelope(factory)
  const extra = new Uint8Array(body.length + 1)
  extra.set(body)
  emit.mockClear()
  for (const badCode of [
    '无效格式',
    'PF|@#!',
    'PFAAAAAA',
    factory.trim().slice(0, -3) + 'dga',
    uncompressed(body, 9),
    uncompressed(body.subarray(0, -1)),
    uncompressed(body.subarray(0, -2)),
    uncompressed(extra),
  ]) {
    await expect(decodeAndApplySaveString(game, badCode)).rejects.toThrow()
    expect(game.world.grid).toBe(originalGrid)
    expect(game).toMatchObject(snapshot)
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
  }
})

test('变长整数、跨字节位段及尾部补位可往返，超长字段被拒绝', () => {
  const data = new BitWriter()
  data.write(7, 3)
  for (const n of [0, 127, 128, 16384, 2 ** 42 - 1]) data.writeVarUint(n)
  const reader = new BitReader(data.finish())
  expect(reader.read(3)).toBe(7)
  for (const n of [0, 127, 128, 16384, 2 ** 42 - 1]) expect(reader.readVarUint()).toBe(n)
  reader.finish()
  expect(() => reader.read(1)).toThrow()
  expect(() => data.writeVarUint(Infinity)).toThrow()
  expect(() => new BitReader(Uint8Array.of(128, 128, 128, 128, 128, 128)).readVarUint()).toThrow()
  const large = new BitWriter()
  large.writeVarUint(SAVE_VERSION)
  large.writeVarUint(2 ** 40)
  expect(() => decodeBody(large.finish())).toThrow()
})

test('v1 代码表完整且无重复，与显示配置的顺序无关', () => {
  // The v1–9 codecs use the original 25/20 indices. Extra catalog
  // entries are named and must never require a new positional index.
  for (const [table, size, registry] of [
    [FLUID_LIST, 25, FLUIDS],
    [SUBSTANCE_LIST, 20, SUBSTANCES],
  ] as const) {
    expect(table).toHaveLength(size)
    expect(new Set(table).size).toBe(size)
    for (const key of table) expect(Object.hasOwn(registry, key)).toBe(true)
  }
  for (const [codes, expected] of [
    [BTYPE_LIST, Object.keys(COSTS)],
    [ITEM_LIST, Object.keys(ITEMS)],
    [FORM_LIST, Object.keys(FORMS)],
    [RULE_LIST, EMERGENT_RULES.map((r) => r.id)],
    [PERK_LIST, ENG_PERKS.map((p) => p.id)],
  ] as const) {
    expect(codes.length).toBe(expected.length)
    expect(new Set(codes)).toEqual(new Set(expected))
  }
})

test('种子越界不得改变已有地图，混合 Unicode 种子可导入', async () => {
  const game = createGame()
  const seed = '铁矿🚂'.repeat(6)
  setupStarterFactory(game, seed)
  const original = game.world.grid
  expect(() => setupStarterFactory(game, seed + '铁')).toThrow()
  expect(game.world.grid).toBe(original)
  expect(game.world.mapSeed).toBe(seed)
  const restored = createGame()
  await decodeAndApplySaveString(restored, await encodeSaveString(game))
  expect(restored.world.mapSeed).toBe(seed)
})
