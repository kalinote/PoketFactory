import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import { getBuildingAt } from '@/world/grid'
import { cellId, solid, liquidAt } from '@/world/space/geometry'
import { loadGame, saveGame, TERRAIN_BACKUP_KEY } from '@/persistence/local'
import { SAVE_KEY } from '@/persistence/version'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { encodeSaveString } from '@/persistence/codec/encode'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { stepSimulation } from '@/simulation/step'
import { original, river } from '../../scripts/watershed-sites'

function local(raw: string, deny = false) {
  const files = new Map([[SAVE_KEY, raw]])
  const g = createGame({
    storage: {
      getItem: (k) => files.get(k) ?? null,
      setItem: (k, v) => {
        if (deny) throw Error('quota')
        files.set(k, v)
      },
    },
  })
  return { g, files }
}

for (const tunnel of [false, true]) {
  test(
    '旧厂基准、供水、备份、占位及地下工程 · ' + (tunnel ? '正下方有隧道' : '天然湖底'),
    { timeout: 90000 },
    async () => {
      const old = original(tunnel)
      const raw = JSON.stringify(serializeGame(old))
      const { g, files } = local(raw)
      expect(loadGame(g, true)).toBe(true)
      const s = g.world.space,
        h = s.hydrology!
      expect(files.get(TERRAIN_BACKUP_KEY)).toBe(raw)
      expect(h.origin).toBe('legacy')
      expect(h.channel.size).toBe(0)
      expect(h.boundaries).toHaveLength(1)
      expect(solid(g.world, cellId(19, 34, -1))).toBe(tunnel)
      expect(g.world.obstacles).toEqual(old.world.obstacles)
      expect(s.changed).toEqual(old.world.space.changed)
      expect(g.economy.coins).toBe(217)
      expect(getBuildingAt(g, 16, 20)?.missing).toEqual(['removed_v1'])
      expect(getBuildingAt(g, 19, 34)?.type).toBe('pump')
      const pump = getBuildingAt(g, 19, 34),
        base = getBuildingAt(old, 19, 34)
      if (pump?.type !== 'pump' || base?.type !== 'pump') throw Error('旧泵消失')
      const migrated = await encodeSaveString(g)
      const compare: { step: number; old: number; current: number; withdrawn: number; source: number }[] = []
      for (let i = 0; i < 180; i++) {
        stepSimulation(g, 1 / 30)
        stepSimulation(old, 1 / 30)
        expect(pump.lastWaterLS).toBeCloseTo(base.lastWaterLS!, 6)
        if (i === 0 || (i + 1) % 30 === 0)
          compare.push({
            step: i + 1,
            old: base.lastWaterLS!,
            current: pump.lastWaterLS!,
            withdrawn: s.ledger.pipeOut,
            source: h.boundaries[0]!.total,
          })
      }
      expect(s.ledger.pipeOut).toBeCloseTo(1200, 5)
      expect(h.boundaries[0]!.total).toBeGreaterThan(0)
      expect(h.boundaries[0]!.total).toBeLessThanOrEqual(1200 + 1e-6)
      expect(liquidAt(s, cellId(19, 34, -2))).toBe(0)
      expect(saveGame(g)).toBe(true)
      const next = files.get(SAVE_KEY)!
      expect(loadGame(g, true)).toBe(true)
      expect(files.get(TERRAIN_BACKUP_KEY)).toBe(raw)
      expect(files.get(SAVE_KEY)).toBe(next)
      const replay = createGame()
      await decodeAndApplySaveString(replay, migrated, true)
      for (let i = 0; i < 180; i++) stepSimulation(replay, 1 / 30)
      expect(replay.world.space.liquids).toEqual(s.liquids)
      expect(replay.world.space.hydrology).toEqual(h)
      expect(replay.world.space.ledger).toEqual(s.ledger)
      if (process.env.Z_METRICS === '1')
        console.log(
          JSON.stringify({
            seed: 'F-2026',
            tunnel,
            pump: [19, 34, 0],
            coins: g.economy.coins,
            shoreline: Object.entries(g.world.obstacles).filter(([, v]) => v === 'water').length,
            changed: [...s.changed],
            lakeDepth: h.beds.get(cellId(19, 34, 0)),
            initial: h.initial,
            originalBackup: files.get(TERRAIN_BACKUP_KEY) === raw,
            flow: compare,
            tunnelLiters: liquidAt(s, cellId(19, 34, -2)),
            missing: getBuildingAt(g, 16, 20)?.missing,
          }),
        )
    },
  )
}

test('不可写备份、未知版本和重复河床都不会覆盖原存档', () => {
  const legacy = JSON.stringify(serializeGame(original(true)))
  const data = JSON.parse(JSON.stringify(serializeGame(river())))
  const bad = JSON.stringify({ ...data, space: { ...data.space, version: 4 } })
  const mixed = structuredClone(data)
  mixed.space.hydrology.boundaries[0].fractions.o2 = 0.2
  data.space.hydrology.beds.push(data.space.hydrology.beds[0])
  for (const raw of [legacy, bad, JSON.stringify(data), JSON.stringify(mixed)]) {
    const { g, files } = local(raw, raw === legacy)
    expect(loadGame(g, true)).toBe(false)
    expect(g.runtime.saveStatus).toBe('protected')
    expect(saveGame(g)).toBe(false)
    expect(files.get(SAVE_KEY)).toBe(raw)
  }
})

test('边界物质移除后停用进水，保留占位信息与其他库存', () => {
  const data = JSON.parse(JSON.stringify(serializeGame(river())))
  const h = data.space.hydrology
  const head = h.boundaries.find((b: { kind: string }) => b.kind === 'headwater')
  head.fractions = { removed_source: 1 }
  h.initial.removed_source = 30
  const g = restoreJson(JSON.stringify(data))
  const s = g.world.space
  expect(s.hydrology!.boundaries.find((b) => b.kind === 'headwater')?.limit).toBe(0)
  expect([...g.world.grid.flat()].some((b) => b?.missing?.includes('removed_source'))).toBe(true)
  expect(s.hydrology!.initial.water).toBeGreaterThan(0)
})

test('旧版兼容取水口随泵升级，保留原有水量账本', () => {
  const { g } = local(JSON.stringify(serializeGame(original(true))))
  expect(loadGame(g, true)).toBe(true)
  const boundary = g.world.space.hydrology!.boundaries[0]!
  expect(boundary.kind).toBe('legacy')
  boundary.limit = 40
  const copy = restoreJson(JSON.stringify(serializeGame(g)))
  expect(copy.world.space.hydrology!.boundaries[0]).toEqual({ ...boundary, limit: 200 })
  expect(copy.world.space.ledger).toEqual(g.world.space.ledger)
})
