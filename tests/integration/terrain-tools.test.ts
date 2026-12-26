import { expect, test } from 'vitest'
import { drySite, metricSite } from '../../scripts/metric-sites'
import { at, build, place } from '../../scripts/z-labs'
import type { GameState } from '@/core/types/game'
import { getObstacle, parseKey } from '@/world/grid'
import { demolishAt, evaluatePlacement } from '@/world/placement'
import { atLevel } from '@/world/space/levels'
import { cellId, cellVolume, heightOf, liquidAt, solid, siteOf, DOWN } from '@/world/space/geometry'
import { RoutePlan } from '@/world/plan'
import { targetsInBox, previewDemolition, demolishTargets } from '@/world/selection'
import { terracesOf, terrainColumn, footingLevel } from '@/world/space/surface'
import { plan, type Work } from '@/world/space/plan'
import { editSpace } from '@/world/space/edit'
import { exposure } from '@/world/space/exposure'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { addLiquid } from '@/simulation/space/matter'
import { stepLiquids } from '@/simulation/space/liquid'
import { decodeBody } from '@/persistence/codec/decode'
import { decodeEnvelope } from '@/persistence/codec/envelope'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { checkpoint } from './experiment'
import baseline from '../fixtures/terrain/01fc331.json'

const start = { x: 14, y: 20 }
function stroke(g: GameState, over: Partial<Work> = {}) {
  return plan(g.world, {
    start,
    end: start,
    tool: 'dig',
    level: 0,
    layers: 1,
    dir: 0,
    opening: 1,
    height: 0.5,
    span: 0,
    thickness: 1,
    material: 'iron',
    target: 0,
    fitting: 'wall',
    ...over,
  })
}
test('T1–T3 地面跨过基准层，连续顶面与地下精确切片，设备落点、拆除和承重', () => {
  const g = drySite(),
    w = g.world
  const bed = (x = 14, y = 20) => terrainColumn(w, x, y, true).bed
  expect(bed()).toBe(0)
  for (const h of [1, 2, 1, 0, -1]) {
    const tool = h > bed() ? 'fill' : 'dig'
    const p = stroke(g, { tool })
    expect(p.edits.map((e) => heightOf(e.cell))).toEqual([Math.min(h, bed())])
    expect(build(g, p.edits).count * 2.25).toBe(2.25)
    expect(bed()).toBe(h)
  }
  place(g, 0, 0, footingLevel(w, 14, 20), 'solar')
  expect(w.space.levels.get(-1)?.grid[20]![14]?.type).toBe('solar')
  expect(stroke(g).blocked.size).toBe(1)
  demolishAt(atLevel(g, -1), 14, 20)
  build(g, stroke(g, { tool: 'fill' }).edits)
  const p = stroke(g, { tool: 'fill', start: { x: 13, y: 19 }, end: { x: 15, y: 21 } })
  expect(build(g, p.edits).count * 2.25).toBe(20.25)
  for (let x = 13; x <= 15; x++)
    for (let y = 19; y <= 21; y++) {
      expect(bed(x, y)).toBe(1)
      expect(getObstacle(g, x, y)).toBe('earth')
      expect(evaluatePlacement(g, x, y, 'solar').ok).toBe(false)
      expect(footingLevel(w, x, y)).toBe(1)
    }
  place(g, 0, 0, footingLevel(w, 14, 20), 'solar')
  expect(w.space.levels.get(1)?.grid[20]![14]?.type).toBe('solar')
  expect(stroke(g, { level: 0, follow: false, tool: 'fill' }).blocked.size).toBe(1)
  build(g, stroke(g, { level: -2, follow: false }).edits)
  expect(bed()).toBe(1)
  expect(solid(w, at(0, 0, -1))).toBe(true)
  expect(solid(w, at(0, 0, -2))).toBe(false)
  expect(w.space.levels.get(1)?.grid[20]![14]?.type).toBe('solar')
  demolishAt(atLevel(g, 1), 14, 20)
  expect(w.space.levels.size).toBe(0)
})

test('T4 邻地、干坑、河湖、人工池、非水液体不改变指令或费用，恢复模拟后只由通路决定流动', () => {
  for (const adjacent of ['land', 'dry', 'river', 'lake', 'pool', 'hexadecane', 'wall']) {
    const g = drySite(),
      s = g.world.space,
      id = at(-1, 0, -1)
    if (adjacent !== 'land') build(g, [{ action: 'dig', cell: id }])
    if (adjacent === 'river') s.hydrology!.channel.add(at(-1))
    if (adjacent === 'lake') g.world.obstacles['13,20'] = 'water'
    const wet = !['land', 'dry'].includes(adjacent)
    if (wet) addLiquid(s, id, { [adjacent === 'hexadecane' ? 'hexadecane' : 'water']: 1200 }, 25)
    if (adjacent === 'wall')
      build(g, [{ action: 'panel', cell: id, dir: 1, fitting: 'wall', material: 'iron' }])
    g.runtime.creativeMode = false
    g.economy.coins = 40
    const p = stroke(g)
    expect(p).toEqual({
      edits: [{ action: 'dig', cell: at(0, 0, -1) }],
      blocked: new Map(),
      skipped: new Set(),
    })
    expect(exposure(g, p.edits)).toBe('')
    const before = [...s.liquids]
    expect(build(g, p.edits)).toMatchObject({ count: 1, cost: 1 })
    expect(g.economy.coins).toBe(39)
    expect([...s.liquids]).toEqual(before)
    for (let i = 0; i < 6; i++) stepLiquids(g, 1 / 30)
    expect(liquidAt(s, at(0, 0, -1)) > 0).toBe(wet && adjacent !== 'wall')
  }
})

test('T5 旧截图的两组矩形逐列向下，反拖同价同顺序，保持原高差', () => {
  expect(baseline.mixed.blocked).toHaveLength(6)
  for (const width of [4, 5]) {
    const g = drySite(),
      s = g.world.space
    const low = stroke(g, { start: { x: 10, y: 10 }, end: { x: 11, y: 12 } }).edits
    build(g, low)
    if (width === 5) for (const e of low) addLiquid(s, e.cell, { water: 1200 }, 25)
    const a = { x: 10, y: 9 },
      b = { x: 9 + width, y: 12 }
    g.runtime.creativeMode = false
    g.economy.coins = 100
    const p = stroke(g, { start: a, end: b })
    expect(p).toEqual(stroke(g, { start: b, end: a }))
    expect([...p.blocked]).toEqual([])
    const inventory = [...s.liquids]
    for (const e of p.edits) {
      const { x, y, z } = siteOf(e.cell)
      expect(z).toBe(x <= 11 && y >= 10 ? -2 : -1)
      expect(stroke(g, { start: { x, y }, end: { x, y } }).edits).toEqual([e])
    }
    expect(p.edits.reduce((v, e) => v + cellVolume(g.world, e.cell) / 1000, 0)).toBe(width === 5 ? 45 : 36)
    expect(editSpace(g, p.edits, true)).toMatchObject({ ok: true, cost: width * 4 })
    expect(build(g, p.edits)).toMatchObject({ cost: width * 4, count: width * 4 })
    expect([...s.liquids]).toEqual(inventory)
    for (const { cell } of p.edits) {
      const { x, y, z } = siteOf(cell)
      expect(terrainColumn(g.world, x, y, true).bed).toBe(z)
    }
  }
})

test('T6 浅水、深水、两相与悬液均取真实底面。挖掘与重力分步，不能穿板或吞掉基础', () => {
  for (const n of [1, 3]) {
    const g = drySite(),
      s = g.world.space
    build(g, stroke(g, { layers: n }).edits)
    for (let z = -n; z < 0; z++)
      addLiquid(s, at(0, 0, z), n === 3 ? { water: 2000, hexadecane: 250 } : { water: 20 }, 25)
    addLiquid(s, at(0, 0, 2), { water: 20 }, 25)
    const before = [...s.liquids]
    const next = at(0, 0, -n - 1)
    expect(stroke(g).edits[0]?.cell).toBe(next)
    build(g, stroke(g).edits)
    expect([...s.liquids]).toEqual(before)
    expect(stroke(g).edits[0]?.cell).toBe(at(0, 0, -n - 2))
    stepLiquids(g, 1 / 30)
    expect(liquidAt(s, next)).toBeGreaterThan(0)
    build(g, [{ action: 'panel', cell: next, dir: DOWN, material: 'iron', fitting: 'wall' }])
    for (const tool of ['dig', 'fill'] as const) expect(stroke(g, { tool }).blocked.has(next)).toBe(true)
  }
  const g = metricSite()
  const ore = parseKey(Object.keys(g.world.ores)[0]!)
  const xy = { x: ore[0], y: ore[1] }
  const base = cellId(...ore, -1)
  expect(stroke(g, { start: xy, end: xy }).blocked.get(base)).toContain('矿脉')
  expect(editSpace(g, [{ action: 'dig', cell: base }])).toMatchObject({ ok: false, cell: base })
})

test.each(['old', 'metric'] as const)(
  'T3/T14 旧 %s 档三轮 JSON/PF，岩石替换稀疏保存，地下室和密闭池不变',
  { timeout: 60000 },
  async (key) => {
    let g = decodeBody(await decodeEnvelope(baseline[key])).candidate
    const [stone, original] = Object.keys(g.world.obstacles)
      .filter((k) => g.world.obstacles[k] === 'rock')
      .map(parseKey)
    const [x, y] = stone!
    const id = cellId(x, y, 0),
      p = { x, y }
    const w = g.world
    const volume = cellVolume(w, at())
    expect(w.space.panels.size).toBe(10)
    expect(solid(w, at(1, 0, -2))).toBe(false)
    expect(getObstacle(g, 14, 20)).toBe('earth')
    expect(getObstacle(g, x, y)).toBe('rock')
    build(g, stroke(g, { start: p, end: p }).edits)
    setAirStock(g, id, { co2: 200, n2: 150 }, 50)
    const redo = () => build(g, stroke(g, { start: p, end: p, tool: 'fill' }).edits)
    const first = redo()
    expect(getObstacle(g, x, y)).toBe('earth')
    expect(first.undo?.()).toBe(true)
    expect(w.space.replacedRocks?.size ?? 0).toBe(0)
    redo()
    place(g, 0, 0, 1, 'solar')
    const raw = serializeGame(g)
    expect(raw.space).toMatchObject({ version: 5, replacedRocks: [id] })
    for (const bad of [
      { version: 6 },
      { version: 4 },
      { replacedRocks: [id, id] },
      { replacedRocks: [at()] },
      { replacedRocks: [] },
    ]) {
      expect(() =>
        restoreJson(JSON.stringify({ ...raw, space: { ...(raw.space as object), ...bad } })),
      ).toThrow()
    }
    for (let i = 0; i < 3; i++) {
      const [json, pf] = await checkpoint(g)
      for (const copy of [json, pf]) {
        const world = copy.world
        expect(getObstacle(copy, ...original!)).toBe('rock')
        expect(getObstacle(copy, x, y)).toBe('earth')
        expect(terrainColumn(world, x, y, true).bed).toBe(1)
        expect(world.space.levels.get(1)?.grid[20]![14]?.type).toBe('solar')
        expect(world.space.panels.size).toBe(10)
        expect(solid(world, at(1, 0, -2))).toBe(false)
        expect(cellVolume(world, at())).toBe(volume)
        expect(world.space.liquids.size).toBe(w.space.liquids.size)
        const air = readAir(copy, cellId(x, y, 1))
        expect(air.amountSL).toBeCloseTo(readAir({ ...g, world: w }, cellId(x, y, 1)).amountSL, 4)
        expect(air.fractions.co2).toBeGreaterThan(0.04)
      }
      g = i % 2 ? json : pf
    }
  },
)

test('T15 全图拖动只产生指令，不给空楼层分配设备网格', () => {
  const g = drySite()
  const drag = () => stroke(g, { start: { x: 0, y: 0 }, end: { x: 47, y: 47 } })
  const begin = performance.now()
  for (let i = 0; i < 25; i++) expect(drag().edits).toHaveLength(2304)
  if (process.env.Z_METRICS) console.log('TERR 48x48 plan ms', (performance.now() - begin) / 25)
  const times: number[] = []
  for (let i = 0; i < 12; i++) {
    const t = performance.now()
    const preview = editSpace(g, drag().edits, true)
    times.push(performance.now() - t)
    expect(preview).toMatchObject({ ok: true, count: 2304 })
  }
  if (process.env.Z_METRICS)
    console.log(
      'TERR 48x48 plan+preview ms',
      times.sort((a, b) => a - b),
    )
  expect(g.world.space.levels.size + g.world.space.changed.size).toBe(0)
  expect(drag().blocked.size).toBe(0)
})

test('T2 只框选地貌上可见的设施，精确层和上覆岩层隔开的地下设备不误拆', () => {
  const g = drySite(),
    w = g.world
  build(g, [
    { action: 'fill', cell: at() },
    { action: 'dig', cell: at(0, 0, -2) },
    { action: 'dig', cell: at(2, 0, -1) },
  ])
  for (const [x, h] of [
    [0, 1],
    [0, -2],
    [1, 0],
    [2, -1],
  ] as const)
    place(g, x, 0, h, 'solar')
  const box = { x1: 14, y1: 20, x2: 16, y2: 20 }
  expect(targetsInBox(g, box).buildings.map((t) => t.z)).toEqual([0])
  const targets = targetsInBox(g, box, null, { follow: true, reveal: false })
  expect(targets.buildings.map((t) => t.z)).toEqual([1, 0, -1])
  const first = previewDemolition(g, targets)
  expect(first.error).toBe('')
  expect(demolishTargets(g, targets, first.signature)).toEqual({ count: 3, totalRefund: 0 })
  expect(w.space.levels.size).toBe(1)
  expect(w.space.levels.get(-2)?.grid[20]?.[14]?.type).toBe('solar')
  expect(w.grid[20]?.[15]).toBeNull()
  expect(terrainColumn(w, 14, 20, true).bed).toBe(1)
  expect(terrainColumn(w, 16, 20, true).bed).toBe(-1)
})
test.each(['belt', 'pipe'] as const)('T2/T15 %s 从坑底拖到高台，两端落在可见的真实地面', (tool) => {
  const g = drySite()
  build(g, [
    { action: 'dig', cell: at(0, 0, -1) },
    { action: 'fill', cell: at(3) },
    { action: 'fill', cell: at(4) },
  ])
  const route = new RoutePlan(g, tool, 'auto', true)
  route.add(start, { x: 18, y: 20 })
  expect(route.order?.error).toBeFalsy()
  expect(route.order?.ids[0]).toBe(at(0, 0, -1))
  expect(route.order?.ids.at(-1)).toBe(at(4, 0, 1))
  expect(route.commit(g)).toBe(true)
  expect(g.world.space.levels.get(-1)?.grid[20]?.[14]?.type).toBe(tool)
  expect(g.world.space.levels.get(1)?.grid[20]?.[18]?.type).toBe(tool)
})
test('T15 局部标高和阴影邻格更新与读档重建相同，撤销还原旧索引', () => {
  const g = drySite(),
    w = g.world
  const before = terracesOf(w)
  const writes = [at(), at(1), at(0, 0, 1), at(8), cellId(0, 0, 0)]
  const tx = build(
    g,
    writes.map((cell) => ({ action: 'fill', cell })),
  )
  const compare = () => {
    const rebuilt = terracesOf({ ...w, space: { ...w.space, changed: new Set(w.space.changed) } })
    expect(terracesOf(w)).toEqual(rebuilt)
  }
  compare()
  expect(tx.undo?.()).toBe(true)
  expect(terracesOf(w)).toBe(before)
  build(
    g,
    writes.map((cell) => ({ action: 'fill', cell })),
  )
  for (const i of [2, 0, 4, 1, 3]) {
    build(g, [{ action: 'dig', cell: writes[i]! }])
    compare()
  }
  expect(terracesOf(w)).toEqual(before)
})
