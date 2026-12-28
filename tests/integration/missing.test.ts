import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import { COLS } from '@/data/balance'
import { getBuildingAt } from '@/world/grid'
import { demolishAt, placeAt } from '@/world/placement'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeEnvelope } from '@/persistence/codec/envelope'
import { restoreJson } from '@/persistence/json/restore'
import { serializeGame } from '@/persistence/json/serialize'
import { stepSimulation } from '@/simulation/step'
import { readAir } from '@/simulation/environment/air'
import { buildingAt, liquidAt } from '@/world/space/geometry'
import { checkpoint, experiment } from './experiment'
import { at, build, lab } from './z-helpers'

test('旧反应腔只清除 auto 误报，保留真实缺失、库存和手动过滤设置', async () => {
  const { x, y } = experiment()
  const g = restoreJson(
    JSON.stringify({
      buildings: [
        { x, y, t: 'smelter', sm: { sf: 'auto', gf: 'auto' }, missing: ['auto'] },
        {
          x: x + 1,
          y,
          t: 'furnace',
          missing: ['auto', 'old_ore'],
          sm: { sf: 'coal', so: 1, gf: 'auto', sl: [{ t: 'coal' }], gIn: { o2: 12 } },
        },
        { x: x + 2, y, t: 'chamber_ext', ce: { sf: 'auto', gf: 'gone_gas' }, missing: ['auto'] },
        { x: x + 3, y, t: 'placeholder', missing: ['auto'] },
        { x: x + 4, y, t: 'tank', missing: ['auto'] },
      ],
    }),
  )
  for (const world of [g, ...(await checkpoint(g))]) {
    expect(getBuildingAt(world, x, y)?.missing).toBeUndefined()
    expect(getBuildingAt(world, x + 1, y)).toMatchObject({
      missing: ['old_ore'],
      solids: [{ type: 'coal' }],
      gasesIn: { o2: 12 },
      portFilters: { 1: ['coal'] },
    })
    expect(getBuildingAt(world, x + 2, y)?.missing).toEqual(['gone_gas'])
    for (const dx of [3, 4]) expect(getBuildingAt(world, x + dx, y)?.missing).toEqual(['auto'])
    for (const { sm, ce } of serializeGame(world).buildings) {
      expect((sm ?? ce)?.sf).toBeUndefined()
      expect((sm ?? ce)?.gf).toBeUndefined()
    }
  }
})

test('跨层 PF 导入清理扩展腔体历史标记，多次读档不再生成', async () => {
  const original = lab()
  build(
    original,
    [1, 2].map((x) => ({ action: 'dig', cell: at(x, 0, -1) })),
  )
  const template = serializeGame(original)
  const buildings = [
    { t: 'chamber_ext', x: 15, y: 20, ce: { sf: 'auto', gf: 'auto' }, missing: ['auto'] },
    { t: 'smelter', x: 16, y: 20, sm: { sf: 'auto', gf: 'auto' } },
  ]
  const space = { ...(template.space as object), levels: [{ z: -1, buildings, temp: [] }] }
  const payload = new TextEncoder().encode(JSON.stringify({ ...template, space }))
  const restored = createGame()
  await decodeAndApplySaveString(restored, await encodeEnvelope(Uint8Array.of(11, ...payload)))
  for (const g of [restored, ...(await checkpoint(restored))]) {
    for (const [i, b] of buildings.entries()) {
      const tile = buildingAt(g.world, at(i + 1, 0, -1))
      expect(tile?.type).toBe(b.t)
      expect(tile?.missing).toBeUndefined()
    }
  }
})

test('缺失建筑原位占位，丢弃旧模块和接口，只能零收益拆除，后续设备仍可用', async () => {
  const { x, y } = experiment()
  const id = y * COLS + x
  const g = restoreJson(
    JSON.stringify({
      coins: 110,
      buildings: [
        { t: 'retired_01', x, y, fl: { fm: { water: 20 } } },
        { t: 'pipe', x: x + 1, y, fl: { fm: { water: 2 } } },
      ],
      modules: [{ id, closed: 2 }],
    }),
  )
  for (const world of [g, ...(await checkpoint(g))]) {
    expect(getBuildingAt(world, x, y)).toMatchObject({ type: 'placeholder', missing: ['retired_01'] })
    expect(getBuildingAt(world, x + 1, y)).toMatchObject({ type: 'pipe', fluids: { water: 2 } })
    stepSimulation(world, 1 / 30)
    expect(world.world.powerState.totalSupply).toBe(0)
    expect(demolishAt(world, x, y)).toBe(true)
    expect(world.economy.coins).toBe(110)
    expect(placeAt(world, x, y, 'placeholder', 0)).toBe(false)
    expect(placeAt(world, x, y, 'belt', 0)).toBe(true)
  }
})

test('已知建筑只标记缺失的固体、封罐、包装与流体，保留同格其他物质', async () => {
  const { x, y } = experiment()
  const g = restoreJson(
    JSON.stringify({
      buildings: [
        { t: 'tank', x, y, fl: { fm: { water: 7, gone: 2 }, fz: { lost: 1 }, pf: { 0: ['gone', 'water'] } } },
        {
          t: 'storage',
          x: x + 1,
          y,
          st: {
            it: [
              'old_ore',
              'coal',
              { t: 'canister', mt: { kind: 'canister', fluids: { lost: 3 } } },
              { t: 'gear', mt: { comp: { missingmetal: 0.5, fe: 0.5 } } },
              {
                t: 'package',
                mt: {
                  kind: 'package',
                  items: [
                    { type: 'obsolete', temp: 20 },
                    { type: 'core', temp: 25 },
                  ],
                },
              },
            ],
          },
        },
        { t: 'belt', x: x + 2, y, bi: { t: 'lost_ore' } },
      ],
    }),
  )
  for (const world of [g, ...(await checkpoint(g))]) {
    expect(getBuildingAt(world, x, y)).toMatchObject({
      type: 'tank',
      missing: ['gone', 'lost'],
      fluids: { water: 7 },
    })
    expect(getBuildingAt(world, x + 1, y)).toMatchObject({
      type: 'storage',
      missing: ['old_ore', 'lost', 'missingmetal', 'obsolete'],
      items: [{ type: 'coal' }, { type: 'package', mat: { items: [{ type: 'core' }] } }],
    })
    expect(getBuildingAt(world, x + 2, y)).toMatchObject({ type: 'belt', missing: ['lost_ore'] })
  }
})

test('跨层 PF 缺失建筑、液层和沉积物，保持相邻物质和气体绝对量，重存不重复占位', async () => {
  const original = lab()
  original.world.space.enabled = true
  const template = serializeGame(original)
  const raw = {
    ...template,
    media: [{ id: at(), fractions: { n2: 0.7, gas_removed: 0.3 }, amountSL: 500, tempC: 22 }],
    space: {
      ...(template.space as object),
      levels: [{ z: 2, buildings: [{ t: 'former', x: 15, y: 20 }], temp: [] }],
      liquids: [
        [at(), [[{ water: 20, removed: 10 }, 25]]],
        [at(0, 0, 1), [[{ removed: 5 }, 15]]],
      ],
      deposits: [[at(), { discontinued: 13 }, 8]],
    },
  }
  const restored = createGame()
  const payload = new TextEncoder().encode(JSON.stringify(raw))
  await decodeAndApplySaveString(restored, await encodeEnvelope(Uint8Array.of(11, ...payload)))
  for (const g of [restored, ...(await checkpoint(restored))]) {
    expect(buildingAt(g.world, at(1, 0, 2))).toMatchObject({ type: 'placeholder', missing: ['former'] })
    expect(buildingAt(g.world, at())).toMatchObject({
      type: 'placeholder',
      missing: ['removed', 'discontinued', 'gas_removed'],
    })
    expect(buildingAt(g.world, at(0, 0, 1))?.type).toBe('placeholder')
    expect(liquidAt(g.world.space, at())).toBe(20)
    expect(g.world.space.deposits.size).toBe(0)
    expect(readAir(g, at()).amountSL).toBeCloseTo(350)
    stepSimulation(g, 1 / 30)
  }
})

test('非法标识、负库存与重复位置不能借占位机制通过校验', () => {
  const { x, y } = experiment()
  for (const buildings of [
    [{ x, y, t: '<invalid>' }],
    [{ x, y, t: 'constructor' }],
    [{ x, y, t: 'tank', fl: { fm: { gone: -3 } } }],
    [
      { x, y, t: 'gone' },
      { x, y, t: 'another' },
    ],
  ])
    expect(() => restoreJson(JSON.stringify({ buildings }))).toThrow()
})

test('删除的产物不会变成默认配方，统计引用与同位置缺失库存合并', async () => {
  const { x, y } = experiment()
  const loaded = restoreJson(
    JSON.stringify({
      deliveredCounts: { retired_part: 3, coal: 2 },
      deliveredFluids: { lost_liquid: 7 },
      buildings: [
        { x, y, t: 'assembler', r: 'retired_part' },
        { x: x + 1, y, t: 'pipe', fl: { f: 'lost_liquid', v: 2 } },
      ],
    }),
  )
  for (const g of [loaded, ...(await checkpoint(loaded))]) {
    expect(g.world.grid.flat().filter(Boolean)).toHaveLength(2)
    expect(getBuildingAt(g, x, y)).toMatchObject({ type: 'placeholder', missing: ['retired_part'] })
    expect(getBuildingAt(g, x + 1, y)).toMatchObject({ type: 'pipe', missing: ['lost_liquid'], fluids: {} })
    expect(g.economy.deliveredCounts).toEqual({ coal: 2 })
  }
})
