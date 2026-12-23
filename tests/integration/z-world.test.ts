import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { createGame } from '@/core/state'
import { atmospherePreset } from '@/data/atmosphere'
import { SAVE_KEY } from '@/persistence/version'
import { saveGame, SPACE_BACKUP_KEY } from '@/persistence/local'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { readAir, setAirStock, sampleAir, setRoomOpening } from '@/simulation/environment/air'
import { mixSpatialAir } from '@/simulation/space/atmosphere'
import { gasLink } from '@/world/space/links'
import { stepSimulation } from '@/simulation/step'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { setupStarterFactory } from '@/world/starter'
import { FACES, adjacent, cellId, faceKey, opposite, siteOf, validCell } from '@/world/space/geometry'
import { editSpace } from '@/world/space/edit'
import { atLevel } from '@/world/space/levels'
import { at, lab } from './z-helpers'
import { checkpoint } from './experiment'

test('Z-1 六个面唯一，负高度、地表和旧水层不冲突', () => {
  const g = createGame()
  const s = g.world.space
  for (const z of [-8, -1, 0, 1, 8]) {
    const id = cellId(7, 7, z)
    expect(siteOf(id)).toEqual({ x: 7, y: 7, z })
    expect(validCell(s, id)).toBe(true)
    for (const d of FACES) {
      const other = adjacent(s, id, d)
      if (other < 0) {
        expect(Math.abs(z)).toBe(8)
        continue
      }
      expect(adjacent(s, other, opposite[d])).toBe(id)
      expect(faceKey(s, id, d)).toBe(faceKey(s, other, opposite[d]))
    }
    atLevel(g, z)
  }
  expect(validCell(s, 48 * 48)).toBe(false)
  expect(s.levels.size).toBe(0)
  expect(s.enabled).toBe(false)
  expect(() => atLevel(g, 9)).toThrow()
})

test('Z-1 同列三层在观察层之外运行，删中层后两种存档保留上下层和真空', async () => {
  const g = lab(),
    x = 14,
    y = 20
  expect(
    editSpace(g, [
      { action: 'dig', cell: cellId(x, y, -1) },
      { action: 'panel', cell: cellId(x, y, 0), dir: 1, material: 'iron', fitting: 'wall' },
      { action: 'panel', cell: cellId(x, y, 0), dir: 4, material: 'iron', fitting: 'wall' },
    ]).ok,
  ).toBe(true)
  const under = atLevel(g, -1),
    roof = atLevel(g, 1)
  setBuildingAt(under, x, y, createBuilding('valve', 2))
  setBuildingAt(g, x, y, createBuilding('storage', 0))
  setBuildingAt(roof, x, y, createBuilding('membrane', 1))
  setBuildingAt(g, x, y, null)
  stepSimulation(roof, 1 / 30)
  expect(getBuildingAt(roof, x, y)?.totalSec).toBeGreaterThan(0)
  setAirStock(g, cellId(x, y, -1), {}, 25)
  setAirStock(g, cellId(x, y, 1), { n2: 782.5 }, 50)
  expect(sampleAir(under, x, y).amountSL).toBe(0)
  for (const w of await checkpoint(roof)) {
    expect(w.world.level).toBe(0)
    expect(getBuildingAt(w, x, y)).toBeNull()
    expect(getBuildingAt(atLevel(w, -1), x, y)).toMatchObject({ type: 'valve', dir: 2 })
    expect(getBuildingAt(atLevel(w, 1), x, y)).toMatchObject({ type: 'membrane', dir: 1 })
    expect(readAir(w, cellId(x, y, 1))).toMatchObject({ amountSL: 782.5, temp: 50 })
    expect(readAir(w, cellId(x, y, -1)).amountSL).toBe(0)
  }
  setupStarterFactory(under, 'F-2026')
  expect(under.world.level).toBe(0)
  expect(under.world.space.enabled).toBe(false)
  expect(under.world.space.levels.size).toBe(0)
})
test('Z-1 双层旧空气按原体积、成分与高度迁移，首次写入保存升级前备份', async () => {
  const storage = new Map<string, string>()
  const g = createGame({
    storage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => {
        storage.set(k, v)
      },
    },
  })
  setupStarterFactory(g, 'F-2026', atmospherePreset('workshop'))
  setAirStock(g, cellId(26, 26, 1), { co2: 500 }, 92)
  expect(saveGame(g)).toBe(true)
  const old = storage.get(SAVE_KEY)
  g.world.space.enabled = true
  expect(saveGame(g)).toBe(true)
  expect(storage.get(SPACE_BACKUP_KEY)).toBe(old)
  for (const w of await checkpoint(g)) {
    expect(sampleAir(w, 26, 26).amountSL).toBe(1800)
    expect(sampleAir(w, 26, 26, 1)).toMatchObject({ amountSL: 500, temp: 92, volumeL: 1800 })
    expect(sampleAir(atLevel(w, 1), 26, 26).fractions).toEqual({ co2: 1 })
  }
  const data = serializeGame(g)
  for (const mix of [
    { version: 78 },
    { changed: [0, 0] },
    { water: [[0, 1e6, 24]] },
    { levels: [{ z: 9 }] },
  ]) {
    expect(() =>
      restoreJson(JSON.stringify({ ...data, space: { ...(data.space as object), ...mix } })),
    ).toThrow()
  }
})

test('迁移旧厂的双层房间可以关顶窗，升温烟气向上混合，打开后由高位接通室外', () => {
  const g = lab()
  setupStarterFactory(g, 'F-2026', atmospherePreset('workshop'))
  const w = g.world
  w.space.enabled = true
  const lower = at(),
    upper = at(0, 0, 1),
    above = at(0, 0, 2)
  setRoomOpening(g, 1, 0)
  setAirStock(g, lower, { ar: 200, n2: 1700 }, 160)
  const trace = readAir(g, upper).fractions.ar!
  expect(gasLink(w, upper, 4)).toBe(0)
  expect(gasLink(w, lower, 4)).toBe(1)
  mixSpatialAir(g)
  expect(readAir(g, upper).fractions.ar).toBeGreaterThan(trace)
  expect(w.atmosphere.flows.get(lower)?.rise).toBeGreaterThan(0)
  expect(readAir(g, above).fractions.ar).toBe(0.01)
  setAirStock(g, upper, { ar: 1800 }, 55)
  mixSpatialAir(g)
  expect(readAir(g, above).fractions.ar).toBe(0.01)
  setRoomOpening(g, 1, 1)
  expect(gasLink(w, upper, 4)).toBe(1)
  mixSpatialAir(g)
  expect(readAir(g, above).fractions.ar).toBeGreaterThan(0.01)
})
