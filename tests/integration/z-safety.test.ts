import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import { AREA } from '@/data/atmosphere'
import { plates } from '@/data/structure'
import { encodeSaveString } from '@/persistence/codec/encode'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { saveGame } from '@/persistence/local'
import { SAVE_KEY } from '@/persistence/version'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { injectWater } from './z-helpers'
import { stepPorts } from '@/simulation/space/ports'
import { setupStarterFactory } from '@/world/starter'
import { editSpace, shell } from '@/world/space/edit'
import { DOWN, UP, panelAt } from '@/world/space/geometry'
import { traceRegion } from '@/world/space/links'
import { basin, faults } from '@/world/space/survey'
import { at, build, lab, pool, boilerLab, run, sumWater } from './z-helpers'

test('Z-7 旧厂本地空间不足时，三维导入不能先替换内存工厂', async () => {
  const map = new Map<string, string>()
  let full = false
  const current = createGame({
    storage: {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        if (full && k === SAVE_KEY) throw new DOMException('full', 'QuotaExceededError')
        map.set(k, v)
      },
    },
  })
  setupStarterFactory(current, '原有工厂')
  expect(saveGame(current)).toBe(true)
  const root = current.world
  const before = map.get(SAVE_KEY)
  full = true
  await expect(decodeAndApplySaveString(current, await encodeSaveString(boilerLab()))).rejects.toThrow(/保留/)
  expect(current.world).toBe(root)
  expect(map.get(SAVE_KEY)).toBe(before)
})

test('Z-7 对面重复、无容积库存、越界改造、悬空设备和板材均拒绝', () => {
  const g = lab()
  build(g, shell(at(), 1, 1, 1))
  const body = serializeGame(g)
  const face = panelAt(g.world.space, at(), UP)!
  const parse = (fields: object) =>
    restoreJson(JSON.stringify({ ...body, space: { ...(body.space as object), ...fields } }))
  const bad = [
    { panels: [face, { ...face, cell: at(0, 0, 1), dir: DOWN }] },
    { panels: [{ ...face, cell: at(0, 0, 5) }] },
    { panels: [{ ...face, paid: 20 }] },
    {
      water: [
        [at(), 1000, 21],
        [at(), 12, 25],
      ],
    },
    { changed: [at(0, 0, 10)] },
    { changed: [at() + AREA * 128] },
    { water: [[at() + AREA * 129, 200, 25]] },
    { version: 3 },
    { water: [[at(), 1, 20]] },
    { liquids: [[at(), [[{ n2: 1 }, 20]]]] },
    {
      liquids: [
        [
          at(),
          [
            [{ water: 800 }, 20],
            [{ hexadecane: 250 }, 32],
          ],
        ],
      ],
    },
    {
      liquids: [
        [
          at(),
          [
            [{ water: 1 }, 20],
            [{ ch3oh: 1 }, 32],
          ],
        ],
      ],
    },
    { liquids: [[at(), [[{ water: -1 }, 20]]]] },
    { liquids: [[at(), [[{ new_missing_id: -1 }, 20]]]] },
    { deposits: [[at(), { water: 1000 }, -4]] },
    {
      deposits: [
        [at(), { water: 1 }, -4],
        [at(), { water: 1 }, -3],
      ],
    },
    { liquids: [[at(), [[{ ch3oh: 980 }, 20]]]], deposits: [[at(), { water: 40 }, -4]] },
    { changed: [at(7, 2, -1)] },
    { levels: [{ z: 3, buildings: [{ x: 14, y: 20, t: 'pipe', d: 1 }], temp: [] }] },
  ]
  for (const invalid of bad) expect(() => parse(invalid)).toThrow()
  setAirStock(g, at(), { n2: 200 }, 25)
  const conflict = serializeGame(g)
  expect(() =>
    restoreJson(
      JSON.stringify({
        ...conflict,
        space: { ...(conflict.space as object), liquids: [[at(), [[{ water: 1000 }, 25]]]] },
      }),
    ),
  ).toThrow(/气相/)
  expect(readAir(g, at()).amountSL).toBe(200)
})

test('Z-7 高温改装保留原板温度，替换或回收整块板时带走显热，拒绝自悬空回填', () => {
  const g = lab(),
    s = g.world.space
  build(g, shell(at(), 1, 1, 1))
  const plate = panelAt(s, at(), UP)!
  plate.temp = 125
  const fitting = {
    action: 'panel',
    cell: at(),
    dir: UP,
    material: 'iron',
    fitting: 'valve',
    opening: 0.8,
  } as const
  build(g, [fitting])
  expect(panelAt(s, at(), UP)?.temp).toBe(125)
  const live = s.ledger
  const q = 100 * plates.iron.capacity
  build(g, [{ ...fitting, material: 'copper' }])
  expect(live.heatOut).toBeCloseTo(q)
  expect(s.ledger).toBe(live)
  expect(panelAt(s, at(), UP)?.temp).toBe(25)
  const id = at(3, 0, 3)
  expect(
    editSpace(g, [
      { action: 'fill', cell: id },
      { ...fitting, cell: id, fitting: 'wall', dir: DOWN },
    ]).ok,
  ).toBe(false)
})

test('Z-7 无法穿墙时定位漏装的顶板、供料接口和蓄水边界', () => {
  const g = lab(),
    w = g.world
  build(g, shell(at(), 3, 3, 4))
  const roof = at(1, 1, 3)
  build(g, [{ action: 'remove', cell: roof, dir: UP }])
  expect(traceRegion(w, at()).escape).toEqual({ id: roof, dir: UP })
  build(g, [{ action: 'panel', cell: roof, dir: UP, material: 'iron', fitting: 'inlet' }])
  stepPorts(g, 1 / 30)
  expect(faults(w)).toContainEqual({ id: roof, dir: UP, reason: '面外未接供料管' })
  expect(traceRegion(w, at()).escape).toBeNull()
  build(
    g,
    pool(6).map((cell) => ({ action: 'dig', cell })),
  )
  expect(basin(w, at(6, 0, -1))).toMatchObject({ capacity: 10000, height: 0 })
})

test('Z-7 十次双格式往返不复制库存、热量、空气、已有设备和计量值', { timeout: 60000 }, async () => {
  let g = boilerLab()
  run(g, 3)
  const site = at(4, 2)
  build(g, shell(site, 1, 1, 1))
  setAirStock(g, site, { n2: 950, ar: 1e-7 }, 38)
  injectWater(g, site, 75.25, 31.75, 10)
  const original = g.world.space
  const water = sumWater(g)
  const before = readAir(g, site)
  const heat = panelAt(original, at(), DOWN)!.temp
  for (let i = 0; i < 10; i++) {
    const save = await encodeSaveString(g)
    const next = createGame()
    await decodeAndApplySaveString(next, save)
    g = restoreJson(JSON.stringify(serializeGame(next)))
    expect(g.world.space.ledger).toEqual(original.ledger)
    expect(g.world.space.levels.size).toBe(2)
    expect(g.world.space.elapsed).toBe(original.elapsed)
    expect(panelAt(g.world.space, at(), DOWN)?.temp).toBe(heat)
    expect(sumWater(g)).toBe(water)
    const a = readAir(g, site)
    expect(a.pressure).toBeCloseTo(before.pressure, 10)
    expect(a.amountSL * a.fractions.ar!).toBeCloseTo(1e-7, 12)
  }
})
