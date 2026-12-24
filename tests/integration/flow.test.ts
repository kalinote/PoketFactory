import { LIQUID_KEYS } from '@/data/fluids'
import { test, expect } from 'vitest'
import { build, at, lab } from './z-helpers'
import { checkpoint } from './experiment'
import { addLiquid } from '@/simulation/space/matter'
import { stepLiquids } from '@/simulation/space/liquid'
import { cellId, liquidAt } from '@/world/space/geometry'
import { river } from '../../scripts/watershed-sites'
import { restoreJson } from '@/persistence/json/restore'
import { serializeGame } from '@/persistence/json/serialize'

const dt = 1 / 30
function basin(ids: number[], channels = true) {
  const g = lab(),
    w = g.world
  delete w.space.liters
  w.ores = {}
  w.obstacles = {}
  w.hubTiles.clear()
  if (channels)
    w.space.hydrology = {
      version: 1,
      origin: 'new',
      beds: new Map(),
      boundaries: [],
      channel: new Set(),
      initial: {},
      initialHeat: 0,
    }
  build(
    g,
    ids.map((cell) => ({ action: 'dig', cell })),
  )
  return g
}
const src = at(0, 0, -1),
  dst = at(1, 0, -1)
test.each([true, false])('FLOW-1 落差不节流，淹没减流，液体按自身黏度流动，河道优化 %s', (channels) => {
  function release(depth: number, key: string, tail = 0) {
    const ids = Array.from({ length: depth }, (_, i) => at(1, 0, -1 - i))
    const g = basin([src, ...ids], channels),
      s = g.world.space
    const temp = key === 'molten_iron' ? 1650 : 25
    addLiquid(s, src, { [key]: 540 }, temp)
    if (tail) addLiquid(s, dst, { [key]: tail }, temp)
    stepLiquids(g, dt)
    const moved = 540 - liquidAt(s, src)
    expect(ids.reduce((sum, id) => sum + liquidAt(s, id), 0)).toBeCloseTo(moved + tail, 7)
    return moved / dt
  }
  for (const key of ['water', 'hexadecane', 'ch3oh', 'molten_iron']) {
    const rate = release(1, key)
    expect(rate).toBeGreaterThan(0)
    for (const depth of [2, 4, 8]) expect(release(depth, key)).toBeCloseTo(rate, 5)
    expect(release(1, key, 480)).toBeLessThan(rate)
  }
  expect(release(1, 'water')).toBeGreaterThan(release(1, 'hexadecane'))
})
test.each([true, false])('FLOW-2 平地波前推进，水位反转后保持惯性，随后衰减，河道优化 %s', (channels) => {
  const ids = Array.from({ length: 11 }, (_, x) => at(x, 0, -1))
  const g = basin(ids, channels),
    s = g.world.space
  addLiquid(s, src, { water: 3600 }, 25)
  let coast = false
  for (let i = 0; i < 300; i++) {
    const a = liquidAt(s, src),
      b = liquidAt(s, dst)
    stepLiquids(g, dt)
    if (a < b && liquidAt(s, src) < a - 0.01) coast = true
    if (i === 59) expect(liquidAt(s, ids[10]!)).toBeGreaterThan(100)
  }
  expect(coast).toBe(true)
  for (const id of ids) expect(liquidAt(s, id)).toBeCloseTo(3600 / 11, 0)
  expect(ids.reduce((n, id) => n + liquidAt(s, id), 0)).toBeCloseTo(3600, 5)
})
test('FLOW-2 河道惯性随 JSON 和 PF 存档恢复，旧河源升级，停用和自定义限流不变', async () => {
  const g = river(),
    s = g.world.space
  stepLiquids(g, dt)
  expect(s.momentum!.size).toBeGreaterThan(0)
  for (const copy of await checkpoint(g)) expect(copy.world.space.momentum).toEqual(s.momentum)
  const b = s.hydrology!.boundaries.find((x) => x.kind === 'headwater')!
  for (const limit of [0, 14, 200]) {
    b.limit = limit
    const w = restoreJson(JSON.stringify(serializeGame(g))).world
    expect(w.space.hydrology!.boundaries.find((x) => x.kind === 'headwater')!.limit).toBe(
      limit === 14 ? 400 : limit,
    )
  }
})
test('FLOW-3 窄口、回水、黏性降低补给量，液位达标停供，实际输入逐物质计量', () => {
  function supply(width: number, volume: number, key: string) {
    const ids = Array.from({ length: width }, (_, i) => cellId(15 + i, 0, -1))
    const g = basin(ids),
      s = g.world.space
    s.hydrology!.boundaries.push({
      kind: 'headwater',
      xy: cellId(15, 0, 0),
      limit: 1440,
      level: 0,
      temp: 25,
      fractions: { [key]: 1 },
      stock: {},
      total: 0,
      heat: 0,
    })
    for (const id of ids) {
      g.world.media.delete(id)
      addLiquid(s, id, { [key]: volume }, 25)
    }
    stepLiquids(g, dt)
    expect(s.materials.in[key] ?? 0).toBeCloseTo(s.ledger.lakeIn, 7)
    return s.ledger.lakeIn / dt
  }
  const rate = supply(5, 1800, 'water')
  expect(rate).toBeGreaterThan(200)
  expect(rate).toBeLessThan(1440)
  expect(supply(3, 1800, 'water')).toBeCloseTo(rate * 0.6, 5)
  expect(supply(5, 2700, 'water')).toBeLessThan(rate)
  expect(supply(5, 3600, 'water')).toBe(0)
  expect(supply(5, 1800, 'hexadecane')).toBeLessThan(rate)
})

test.each(LIQUID_KEYS)('FLOW 通用输运 %s 在相变前可从河源流入并越过深坎，按实际库存守恒', (key) => {
  const deep = at(1, 0, -2)
  const g = basin([src, dst, deep]),
    s = g.world.space
  const b = {
    kind: 'headwater' as const,
    xy: at(),
    limit: 1440,
    level: 0,
    temp: 25,
    fractions: { [key]: 1 },
    stock: {},
    total: 0,
    heat: 0,
  }
  s.hydrology!.boundaries.push(b)
  g.world.media.clear()
  addLiquid(s, src, { [key]: 540 }, 25)
  for (let i = 0; i < 12; i++) stepLiquids(g, dt)
  expect(b.total).toBeGreaterThan(0)
  expect(liquidAt(s, deep)).toBeGreaterThan(0)
  const stock = [...s.liquids.values()]
    .flatMap((c) => c.layers)
    .reduce((sum, l) => sum + (l.fluids[key] ?? 0), 0)
  expect(stock).toBeCloseTo(540 + b.total, 6)
})
