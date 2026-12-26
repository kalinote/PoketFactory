import './mat-fixtures'
import { expect, test } from 'vitest'
import { drySite, metricSite } from '../../scripts/metric-sites'
import { at, build, lab, place } from '../../scripts/z-labs'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { airStock, readAir, setAirStock } from '@/simulation/environment/air'
import { addAmounts } from '@/simulation/fluid/liquids'
import { addLiquid, pumpSample } from '@/simulation/space/matter'
import { coalesced, detailedCells, stepChannels } from '@/simulation/space/channel'
import { stepLiquids } from '@/simulation/space/liquid'
import { stepSimulation } from '@/simulation/step'
import { editSpace, type Edit } from '@/world/space/edit'
import { cellId, cellVolume, heightOf, liquidAt, solid, UP } from '@/world/space/geometry'
import { terrainColumn } from '@/world/space/surface'
import { checkpoint } from './experiment'

const z = (level: number) => at(0, 0, level)
const dig = (cell: number) => ({ action: 'dig', cell }) as const
const fill = (cell: number) => ({ action: 'fill', cell }) as const
const ceiling = (cell: number) =>
  ({ action: 'panel', cell, dir: UP, material: 'iron', fitting: 'wall' }) as const
function stock(g: GameState) {
  const w = g.world,
    s = w.space
  const fluids: Amounts = {},
    gas: Amounts = {}
  let sensible = 0
  for (let h = s.minZ; h <= s.maxZ; h++) {
    const id = z(h)
    if (solid(w, id)) continue
    const air = readAir(g, id)
    addAmounts(gas, airStock(air))
    sensible += air.capacity * (air.temp - 25)
    for (const l of s.liquids.get(id)?.layers ?? []) {
      addAmounts(fluids, l.fluids)
      sensible += l.capacity * (l.temp - 25)
    }
  }
  return { fluids, gas, sensible }
}
function verify(g: GameState, before: ReturnType<typeof stock>) {
  const after = stock(g)
  for (const k of ['fluids', 'gas'] as const) {
    expect(Object.keys(after[k]).sort()).toEqual(Object.keys(before[k]).sort())
    for (const [key, n] of Object.entries(before[k])) expect(after[k][key]).toBeCloseTo(n!, 6)
  }
  expect(after.sensible).toBeCloseTo(before.sensible, 5)
  for (const [id, l] of g.world.space.liquids) {
    expect(solid(g.world, id)).toBe(false)
    expect(l.liters).toBeGreaterThan(0)
    expect(l.liters).toBeLessThanOrEqual(cellVolume(g.world, id) + 1e-8)
  }
}
const unchanged = (g: GameState) =>
  structuredClone({
    space: { ...g.world.space, levels: undefined },
    air: g.world.media,
    money: g.economy.coins,
  })

test.each([[900], [2250, 900], [2250, 2250, 2250]].map((v) => ({ liters: v })))(
  'T7 单列抬升 $liters L，旁边更低，预览只读，暂停撤销还原气液动量，恢复后可以外流',
  ({ liters }) => {
    const g = drySite(),
      s = g.world.space
    const h = -liters.length
    build(g, [...liters.map((_, i) => dig(z(h + i))), ...[-1, -2, -3, -4].map((k) => dig(at(1, 0, k)))])
    liters.forEach((n, i) => addLiquid(s, z(h + i), { water: n }, 25))
    s.momentum = new Map([
      [z(h) * 6 + 1, 1],
      [-(at(-1) * 2 + 1), 3],
      [at(6) * 6 + 1, 2],
    ])
    s.currents.set(z(h), { dir: 1, rate: 50 })
    s.flows.set(z(h), 30)
    s.phaseRates.set(z(h), 1)
    s.phaseLimit.set(z(h), 'test')
    g.runtime.creativeMode = false
    g.economy.coins = 33
    const before = stock(g),
      snapshot = unchanged(g)
    for (let i = 0; i < 4; i++) {
      const p = editSpace(g, [fill(z(h))], true)
      if (!p.ok) throw Error(p.reason)
      expect(p.draft!.space.liquids.has(z(h))).toBe(false)
      expect(unchanged(g)).toEqual(snapshot)
    }
    const result = build(g, [fill(z(h))])
    expect(g.economy.coins).toBe(32)
    expect(solid(g.world, z(h))).toBe(true)
    expect([...s.momentum]).toEqual([[at(6) * 6 + 1, 2]])
    expect(s.currents.size + s.flows.size + s.phaseRates.size + s.phaseLimit.size).toBe(0)
    expect([...s.liquids.keys()].every((id) => id % 2304 === at())).toBe(true)
    expect(liters.map((_, i) => liquidAt(s, z(h + 1 + i)))).toEqual(liters)
    const c = terrainColumn(g.world, 14, 20, true)
    expect(c.depth).toBeCloseTo(liters.reduce((a, b) => a + b, 0) / 2250, 8)
    verify(g, before)
    expect(result.undo?.()).toBe(true)
    expect(unchanged(g)).toEqual({
      ...snapshot,
      space: { ...snapshot.space, revision: snapshot.space.revision + 2 },
    })
    const committed = build(g, [fill(z(h))])
    stepSimulation(g, 1 / 30)
    expect(committed.undo?.()).toBe(false)
    for (let i = 0; i < 15; i++) stepLiquids(g, 1 / 30)
    expect([...s.liquids.keys()].some((id) => id % 2304 !== at())).toBe(true)
  },
)

test('T7 两层多列一次抬升，挤液高于原水面，悬液与其他列不动，命令顺序无关', () => {
  for (const reverse of [false, true]) {
    const g = drySite(),
      s = g.world.space
    build(g, [dig(z(-1)), dig(at(1, 0, -1))])
    addLiquid(s, z(-1), { water: 1400 }, 62)
    addLiquid(s, at(1, 0, -1), { hexadecane: 710 }, 35)
    addLiquid(s, z(3), { ch3oh: 25 }, 5)
    const detached = s.liquids.get(z(3))
    const batch = [fill(z(-1)), fill(at(1, 0, -1)), fill(at()), fill(at(1))]
    const before = stock(g)
    build(g, reverse ? batch.reverse() : batch)
    expect(s.liquids.get(z(3))).toBe(detached)
    expect(s.liquids.get(z(1))?.layers[0]).toMatchObject({ fluids: { water: 1400 }, temp: 62 })
    expect(s.liquids.get(at(1, 0, 1))?.layers[0]).toMatchObject({ fluids: { hexadecane: 710 }, temp: 35 })
    expect(s.liquids.size).toBe(3)
    verify(g, before)
  }
})
test.each([
  { key: 'brine', temp: 38 },
  { key: 'hexadecane', temp: 40 },
  { key: 'molten_lead', temp: 430 },
  { key: 'heavy', temp: 11 },
])('T8 $key 分层、分割、混合、热量和显式气包守恒', ({ key, temp }) => {
  const g = drySite(),
    s = g.world.space
  build(g, [dig(z(-1)), dig(z(-2))])
  addLiquid(s, z(-2), { water: 1500, [key]: 750 }, temp)
  addLiquid(s, z(-1), { water: 600 }, 53)
  setAirStock(g, z(-1), { co2: 300, n2: 280 }, 75)
  setAirStock(g, z(0), { o2: 400 }, 9)
  const before = stock(g)
  build(g, [fill(z(-2))])
  verify(g, before)
  expect(liquidAt(s, z(-1))).toBeCloseTo(2250, 6)
  expect(liquidAt(s, z(0))).toBeCloseTo(600, 6)
  const layers = s.liquids.get(z(-1))!.layers
  if (key === 'brine') {
    expect(layers).toHaveLength(1)
    expect(s.liquids.get(z(0))!.layers[0]!.fluids.brine).toBeGreaterThan(0)
  } else {
    expect(layers).toHaveLength(2)
    expect(layers[0]!.density).toBeGreaterThan(layers[1]!.density)
  }
  expect(readAir(g, z(-1)).amountSL).toBe(0)
  expect(readAir(g, z(0)).amountSL).toBeCloseTo(980)
  expect(s.ledger.pipeIn + s.ledger.pipeOut + s.ledger.lakeIn + s.ledger.lakeOut).toBe(0)
})
test.each([1000, 1800, 3600])(
  'T8 历史格容 %i L 抬升两相，真空不补气，JSON/PF 保持物质与温度',
  async (liters) => {
    const g = lab(liters),
      s = g.world.space
    build(g, [dig(z(-1))])
    addLiquid(s, z(-1), { water: (liters * 2) / 3, hexadecane: liters / 3 }, 27)
    setAirStock(g, z(0), {}, 25)
    const before = stock(g)
    build(g, [fill(z(-1))])
    verify(g, before)
    for (const site of await checkpoint(g)) {
      expect(readAir(site, z(0)).amountSL).toBe(0)
      expect(site.world.space.liquids.get(z(0))?.layers.map((l) => l.temp)).toEqual([27, 27])
      verify(site, before)
    }
  },
)

test.each(['封顶', '超压', '液封', '固体沉积', '支架', '资金', '越界', '设备', '拆基础'])(
  'T9 %s 拒绝整笔，失败无草稿污染',
  (scenario) => {
    const g = drySite(),
      s = g.world.space
    build(g, [dig(z(-1)), dig(z(-2))])
    const edits: Edit[] = [fill(at(1)), fill(z(-2))]
    if (scenario === '封顶') {
      build(g, [{ ...ceiling(z(-1)), dir: 1 }, ceiling(z(-1))])
      addLiquid(s, z(-2), { water: 900 }, 10)
      addLiquid(s, z(-1), { hexadecane: 1750 }, 21)
    } else if (scenario === '超压') {
      build(g, [{ ...ceiling(z(-1)), dir: 1 }, ceiling(z(-1))])
      setAirStock(g, z(-1), { n2: 22000 }, 25)
      setAirStock(g, z(-2), { co2: 9000 }, 50)
    } else if (scenario === '液封') {
      addLiquid(s, z(-1), { water: 2250 }, 25)
      setAirStock(g, z(-2), { co2: 20 }, 25)
    } else if (scenario === '固体沉积')
      s.deposits.set(z(-2), { liters: 2, amounts: { water: 1 }, capacity: 1, temp: -2, conductivity: 1 })
    else if (scenario === '支架') build(g, [{ action: 'post', cell: z(0) }])
    else if (scenario === '资金') {
      g.runtime.creativeMode = false
      g.economy.coins = 1
    } else if (scenario === '越界') edits.push(fill(z(s.maxZ + 1)))
    else if (scenario === '设备') place(g, 0, 0, -2, 'solar')
    else {
      place(g, 0, 0, -2, 'pipe')
      edits[1] = dig(z(-3))
    }
    const snapshot = unchanged(g)
    for (const preview of [true, true, false]) {
      const res = editSpace(g, edits, preview)
      expect(res.ok).toBe(false)
      if (scenario === '封顶')
        expect(res).toMatchObject({ cell: z(-1), reason: expect.stringContaining('400 L') })
      if (scenario === '超压') expect(res).toMatchObject({ reason: expect.stringContaining('12 bar') })
      expect(unchanged(g)).toEqual(snapshot)
    }
  },
)

test('T10 填满真实源头，停供、断开吸口。重开后按原边界记账', () => {
  const g = metricSite(),
    w = g.world,
    s = w.space,
    h = s.hydrology!
  const source = h.boundaries.find((b) => b.kind === 'headwater')!
  const id = source.xy
  const x = id % 48,
    y = Math.floor(id / 48)
  const { bed } = terrainColumn(w, x, y, true)
  const target = cellId(x, y, -1)
  expect(heightOf(target)).toBe(-1)
  expect(bed).toBeLessThan(0)
  expect(pumpSample(w, id).sample).toBeDefined()
  const initial = structuredClone(source)
  const edits = Array.from({ length: 1 - bed }, (_, i) => fill(cellId(x, y, bed + i)))
  build(g, edits)
  expect(source).toEqual(initial)
  expect(solid(w, id)).toBe(true)
  expect(pumpSample(w, id).sample).toBeUndefined()
  expect(terrainColumn(w, x, y, true).bed).toBe(1)
  for (let i = 0; i < 10; i++) stepLiquids(g, 1 / 30)
  expect(source).toEqual(initial)
  for (const cell of s.liquids.keys()) expect(solid(w, cell)).toBe(false)
  build(
    g,
    edits.reverse().map((e) => dig(e.cell)),
  )
  for (let i = 0; i < 40; i++) stepLiquids(g, 1 / 30)
  expect(source.total).toBeGreaterThan(initial.total)
  expect(source.total - initial.total).toBeCloseTo((source.stock.water ?? 0) - (initial.stock.water ?? 0), 5)
  expect(pumpSample(w, id).cell).toBe(target)
})

test('T10 跨过 Z0 的积液按面求解，撤销与重算不能复用旧河床缓存', () => {
  const g = drySite(),
    w = g.world,
    s = w.space
  const deep = z(-2),
    shallow = z(-1),
    above = z(0)
  build(g, [dig(deep), dig(shallow)])
  addLiquid(s, deep, { water: 2250 }, 25)
  addLiquid(s, shallow, { water: 720 }, 25)
  stepChannels(w, 1 / 30)
  expect(coalesced(s, shallow, shallow)).toBe(true)
  const first = build(g, [fill(deep)])
  expect(coalesced(s, shallow, shallow)).toBeFalsy()
  expect(detailedCells(s)).toContain(above)
  expect(first.undo?.()).toBe(true)
  expect(s.liquids.has(above)).toBe(false)
  stepChannels(w, 1 / 30)
  expect(coalesced(s, shallow, shallow)).toBe(true)
  build(g, [fill(deep)])
  expect(liquidAt(s, above)).toBeCloseTo(720)
  stepChannels(w, 1 / 30)
  expect(coalesced(s, shallow, shallow)).toBe(false)
  expect(detailedCells(s, false)).toEqual(expect.arrayContaining([shallow, above]))
})

test('T9 两列封顶、另列可施工，独立给出全部缺量和高度，失败不改动任何列', () => {
  const g = drySite(),
    s = g.world.space
  const blocked = [z(-1), at(1, 0, -1)]
  for (const [i, cell] of blocked.entries()) {
    build(g, [dig(cell), { ...ceiling(cell), dir: 0 }, ceiling(cell)])
    addLiquid(s, cell, { water: 900 + 200 * i }, 18)
  }
  const before = unchanged(g)
  for (const preview of [true, false]) {
    const r = editSpace(g, [fill(at(-1)), ...blocked.map(fill)], preview)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect([...r.blocked!.keys()]).toEqual(blocked)
      expect([...r.blocked!.values()]).toEqual([
        expect.stringContaining('900 L'),
        expect.stringContaining('1100 L'),
      ])
    }
    expect(unchanged(g)).toEqual(before)
  }
})
test('T9 同一笔不能先填再挖释放新气体', () => {
  const g = drySite()
  const before = unchanged(g)
  for (const edits of [
    [fill(z(0)), dig(z(0))],
    [dig(z(-1)), fill(z(-1))],
  ]) {
    expect(editSpace(g, edits).ok).toBe(false)
    expect(unchanged(g)).toEqual(before)
  }
})
