import { test, expect } from 'vitest'
import { atmospherePreset } from '@/data/atmosphere'
import { COLS, ROWS } from '@/data/balance'
import {
  METRIC,
  cellCenterM,
  TILE_M,
  CELL_L,
  LEVEL_M,
  depthM,
  faceAreaM2,
  faceSpeedMS,
  litersAtDepth,
  segmentLength,
  SLOPE_DEG,
} from '@/data/scale'
import { readAir } from '@/simulation/environment/air'
import { cellId, cellVolume, gasVolume, FACES, intakePoint } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { addLiquid } from '@/simulation/space/matter'
import { basin } from '@/world/space/survey'
import { drySite, metricSite } from '../../scripts/metric-sites'
import { build, at } from '../../scripts/z-labs'
import { checkpoint } from './experiment'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { decodeBody } from '@/persistence/codec/decode'
import { decodeEnvelope } from '@/persistence/codec/envelope'
import old from '../fixtures/unit/89f409c.json'

test('UNIT-0 原始版本生成的 PF 保留单层、双层、局部、实验格容与无空间版本', async () => {
  for (const [key, record] of Object.entries(old)) {
    const g = decodeBody(await decodeEnvelope(record.code)).candidate
    const w = g.world
    expect(w.space.scale, key).toBe('legacy')
    expect(cellVolume(w, at())).toBe(record.volume)
    expect(readAir(g, at()).amountSL).toBeCloseTo(record.airSL, 8)
    expect(readAir(g, at()).pressure).toBeCloseTo(record.airP, 8)
    if ('initial' in record) expect(w.space.hydrology!.initial).toEqual(record.initial)
    for (const copy of await checkpoint(g)) expect(cellVolume(copy.world, at())).toBe(record.volume)
  }
})

test.each(['plain', 'valley'] as const)(
  'A1 实际新图 %s · 上下空气层只定义气氛与接口，不切分物理空间',
  async (preset) => {
    for (const layers of [1, 2] as const) {
      const map = atmospherePreset(preset)
      map.layers = layers
      map.regions.push({ x: 14, y: 20, width: 1, height: 1, volumeL: 4000, amountSL: 2000 })
      const g = metricSite(map)
      const w = g.world
      expect(w.space.scale).toBe(METRIC)
      expect(w.space.liters).toBeUndefined()
      expect(COLS * TILE_M).toBe(72)
      expect(ROWS * TILE_M).toBe(72)
      expect(LEVEL_M).toBe(1)
      for (const z of [-8, -1, 0, 1, 8]) {
        const id = at(0, 0, z)
        expect(cellVolume(atLevel(g, z).world, id)).toBe(2250)
        if (z >= 0) expect(readAir(g, id).amountSL).toBe(z < layers ? 1125 : 2250)
      }
      expect(w.space.hydrology!.boundaries.map((b) => b.limit).sort((a, b) => a - b)).toEqual([495, 900])
      const raw = JSON.parse(JSON.stringify(serializeGame(g)))
      expect(raw.space).toMatchObject({ version: 4, scale: METRIC })
      for (const bad of [
        { version: 5 },
        { scale: undefined },
        { scale: 'unknown' },
        { scale: 'legacy' },
        { version: 3 },
        { liters: 2250 },
        { hydrology: undefined },
      ]) {
        expect(() => restoreJson(JSON.stringify({ ...raw, space: { ...raw.space, ...bad } }))).toThrow()
      }
      for (const copy of await checkpoint(g)) {
        expect(copy.world.space.scale).toBe(METRIC)
        expect(cellVolume(copy.world, at())).toBe(2250)
        expect(readAir(copy, at()).amountSL).toBe(1125)
      }
    }
  },
)

test('A1 几何、折返、截面和液深使用独立手算值', () => {
  const g = drySite(),
    w = g.world,
    s = w.space
  expect(FACES.map(faceAreaM2)).toEqual([1.5, 1.5, 1.5, 1.5, 2.25, 2.25])
  expect(cellCenterM({ x: 0, y: 0, z: 0 })).toEqual({ x: 0.75, y: 0.75, z: 0.5 })
  expect(cellCenterM({ x: 47, y: 3, z: -3 })).toEqual({ x: 71.25, y: 5.25, z: -2.5 })
  expect(CELL_L).toBe(2250)
  expect(SLOPE_DEG).toBeCloseTo(33.690067526, 8)
  expect(segmentLength(s, 1, 0)).toBe(1.5)
  expect(segmentLength(s, 4, 1)).toBe(1)
  expect(segmentLength(s, 1, 1)).toBeCloseTo(1.802775638, 8)
  expect(segmentLength(s, 3, -3)).toBeCloseTo(3.802775638, 8)
  expect(segmentLength(s, 1, 0, 3)).toBe(6)
  expect(faceSpeedMS(200, 0, 0.4)).toBeCloseTo(1 / 3, 9)
  expect(faceSpeedMS(225, 5, 1)).toBe(0.1)
  expect(faceSpeedMS(12, 1, 0)).toBe(0)
  const cells = Array.from({ length: 12 }, (_, i) =>
    cellId(14 + (i % 3), 20 + Math.floor((i % 6) / 3), -1 - Math.floor(i / 6)),
  )
  build(
    g,
    cells.map((cell) => ({ cell, action: 'dig' })),
  )
  expect(basin(w, at(0, 0, -2))!.capacity).toBe(27000)
  expect(intakePoint(w, at())).toMatchObject({ height: 225, lip: 202.5 })
  const id = at(0, 0, -2)
  addLiquid(s, id, { water: 250 }, 25)
  expect(depthM(250, cellVolume(w, id))).toBeCloseTo(1 / 9, 10)
  expect(litersAtDepth(0.4, 2250)).toBe(900)
  expect(gasVolume(w, id)).toBe(2000)
})
