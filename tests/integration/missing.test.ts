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
import { at, lab } from './z-helpers'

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
