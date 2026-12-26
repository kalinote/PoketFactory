import { test, expect } from 'vitest'
import { atmospherePreset } from '@/data/atmosphere'
import { createGame } from '@/core/state'
import { setupStarterFactory } from '@/world/starter'
import { METRIC } from '@/data/scale'
import { cellVolume } from '@/world/space/geometry'
import { shell } from '@/world/space/edit'
import { activateMetricCopy, metricBackups, previewMetricCopy } from '@/persistence/metric'
import { backupKeys, TERRAIN_BACKUP_KEY } from '@/persistence/backups'
import { decodeAndApplySaveString, decodeBody } from '@/persistence/codec/decode'
import { decodeEnvelope } from '@/persistence/codec/envelope'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { loadGame, saveGame, upgradeTerrain } from '@/persistence/local'
import { SAVE_KEY } from '@/persistence/version'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { addLiquid } from '@/simulation/space/matter'
import { stepLiquids } from '@/simulation/space/liquid'
import { at, build, lab, place } from '../../scripts/z-labs'
import { initializeWatershed } from '@/world/watershed'
import { metricSite } from '../../scripts/metric-sites'
import originals from '../fixtures/unit/89f409c.json'
import { checkpoint } from './experiment'

function facility() {
  const g = lab(1800)
  initializeWatershed(g, 'legacy')
  g.runtime.paused = true
  build(g, shell(at(), 1, 1, 1))
  setAirStock(g, at(1), {}, 25)
  setAirStock(g, at(2), { co2: 810, n2: 90 }, 55)
  const pipe = place(g, 3, 0, 0, 'pipe')
  if (pipe.type !== 'pipe') throw Error()
  pipe.fluids = { water: 46.2 }
  const files = new Map<string, string>()
  let fail = ''
  g.storage = {
    getItem: (k) => files.get(k) ?? null,
    setItem: (k, v) => {
      if (fail && k.endsWith(fail)) throw Error('磁盘满')
      files.set(k, v)
    },
    removeItem: (k) => {
      files.delete(k)
    },
  }
  expect(saveGame(g)).toBe(true)
  return {
    g,
    files,
    block: (what: string) => {
      fail = what
    },
  }
}

test('A12 只在副本上转换封闭气室、真空、污染气体及设备库存，允许恢复原厂', async () => {
  const { g, files } = facility()
  const old = files.get(SAVE_KEY)
  expect(g.world.media.has(at())).toBe(false)
  const preview = previewMetricCopy(g)
  expect(preview.original).toBe(old)
  expect(preview.report.backgroundSL.n2).toBeGreaterThan(0)
  expect(files.get(SAVE_KEY)).toBe(old)
  expect(cellVolume(g.world, at())).toBe(1800)
  const key = activateMetricCopy(g, preview)
  expect(files.get(key)).toBe(old)
  expect(metricBackups(g.storage!)).toEqual([key])
  expect(loadGame(g, true)).toBe(true)
  expect(g.world.space.scale).toBe(METRIC)
  expect(g.world.space.momentum?.size).toBe(0)
  expect(g.world.space.transfer).toEqual(preview.report)
  expect(() => previewMetricCopy(g)).toThrow('已经')
  for (const c of [g, ...(await checkpoint(g))]) {
    expect(readAir(c, at())).toMatchObject({ amountSL: 1800, volumeL: 2250 })
    expect(readAir(c, at()).pressure).toBeCloseTo(0.8106, 9)
    expect(readAir(c, at(1)).amountSL).toBe(0)
    expect(readAir(c, at(2))).toMatchObject({ amountSL: 900, fractions: { co2: 0.9, n2: 0.1 }, temp: 55 })
    expect(readAir(c, at(4)).amountSL).toBe(2250)
    expect(c.world.grid[20]![17]).toMatchObject({ fluids: { water: 46.2 } })
  }
  const restored = restoreJson(files.get(key)!)
  expect(cellVolume(restored.world, at())).toBe(1800)
  expect(restored.world.space.transfer).toBeUndefined()
})
test('A12 预检发现冲突，或备份、暂存、正式写入失败，不得切换或覆盖原件', async () => {
  const { g, files, block } = facility(),
    w = g.world
  const old = files.get(SAVE_KEY)
  const preview = previewMetricCopy(g)
  for (const suffix of ['before_metric_0', 'metric_staging', SAVE_KEY]) {
    block(suffix)
    expect(() => activateMetricCopy(g, preview)).toThrow('磁盘满')
    expect(g.world).toBe(w)
    expect(files.get(SAVE_KEY)).toBe(old)
  }
  block('')
  files.set(SAVE_KEY, 'another tab')
  expect(() => activateMetricCopy(g, preview)).toThrow('本地存档已更新')
  expect(files.get(SAVE_KEY)).toBe('another tab')
  files.set(SAVE_KEY, old!)
  expect(() => activateMetricCopy(g, { ...preview, report: { ...preview.report, gasSL: 1 } })).toThrow(
    '转换记录不一致',
  )
  expect(files.get(SAVE_KEY)).toBe(old)
  g.economy.coins++
  expect(() => activateMetricCopy(g, preview)).toThrow('工厂已变化')
  expect(files.get(SAVE_KEY)).toBe(old)
  setAirStock(g, at(), { n2: 31000 }, 25)
  expect(() => previewMetricCopy(g)).toThrow('绝压')
  const river = decodeBody(await decodeEnvelope(originals.river.code)).candidate
  river.runtime.paused = true
  const initial = JSON.stringify(serializeGame(river))
  expect(() => previewMetricCopy(river)).toThrow('1350 L')
  expect(JSON.stringify(serializeGame(river))).toBe(initial)
  const explicit = lab(3600)
  explicit.runtime.paused = true
  initializeWatershed(explicit, 'legacy')
  addLiquid(explicit.world.space, at(), { water: 3600 }, 25)
  expect(() => previewMetricCopy(explicit)).toThrow('1350 L')
})
test('A12 双层原版 PF 迁移一次，米制原生边界、动量与温度连续往返三次', async () => {
  const dual = decodeBody(await decodeEnvelope(originals.dual.code)).candidate
  upgradeTerrain(dual, dual)
  dual.runtime.paused = true
  const converted = restoreJson(previewMetricCopy(dual).metric)
  expect(converted.world.space.liquids.get(at(0, 0, -1))?.liters).toBe(480)
  const g = metricSite()
  stepLiquids(g, 1 / 30)
  expect(g.world.space.momentum!.size).toBeGreaterThan(0)
  const limits = [0, 31.5]
  g.world.space.hydrology!.boundaries.forEach((b, i) => (b.limit = limits[i]!))
  const copy = async (round: number) => {
    let c = g
    for (let i = 0; i < 3; i++) {
      c = (await checkpoint(c))[round]!
      expect(c.world.space.scale).toBe(METRIC)
      expect(c.world.space.momentum).toEqual(g.world.space.momentum)
      expect(c.world.space.hydrology).toEqual(g.world.space.hydrology)
      expect(c.world.space.liquids).toEqual(g.world.space.liquids)
    }
  }
  await copy(0)
  await copy(1)
})

test('A12 每份待地形升级的原始 PF 独立可恢复，重复导入复用备份，写盘失败不替换', async () => {
  const { g, files, block } = facility()
  const { dual, planar, lab } = originals
  for (const save of [planar, dual, planar]) {
    await decodeAndApplySaveString(g, save.code, true)
    expect(cellVolume(g.world, at())).toBe(save.volume)
  }
  const keys = backupKeys(g.storage!, TERRAIN_BACKUP_KEY)
  expect(keys.map((k) => files.get(k))).toEqual([planar.code, dual.code])
  const current = files.get(SAVE_KEY),
    originalWorld = g.world
  block(TERRAIN_BACKUP_KEY + '_2')
  await expect(decodeAndApplySaveString(g, lab.code, true)).rejects.toThrow('磁盘满')
  expect(g.world).toBe(originalWorld)
  expect(files.get(SAVE_KEY)).toBe(current)
  expect(backupKeys(g.storage!, TERRAIN_BACKUP_KEY)).toEqual(keys)
  block('')
  await decodeAndApplySaveString(g, files.get(keys[1]!)!, true)
  expect(cellVolume(g.world, at())).toBe(1800)
})

test('A12 历史补给率只按存档原有空气柱还原，避免把双层图自定义限流误当成单层旧默认值', () => {
  const g = createGame({ random: () => 0.5 })
  const atmosphere = atmospherePreset()
  atmosphere.layers = 2
  setupStarterFactory(g, 'F-2026', atmosphere)
  initializeWatershed(g, 'new')
  const source = g.world.space.hydrology!.boundaries.find((b) => b.kind === 'headwater')!
  expect(cellVolume(g.world, source.xy)).toBe(1800)
  for (const [limit, restored] of [
    [0, 0],
    [25.2, 720],
    [50.4, 50.4],
  ] as const) {
    source.limit = limit
    const copy = restoreJson(JSON.stringify(serializeGame(g)))
    expect(copy.world.space.hydrology!.boundaries.find((b) => b.kind === 'headwater')!.limit).toBe(restored)
  }
})
