import { test, expect } from 'vitest'
import { stepTrap } from '@/simulation/fluid/trap'
import { returnWater } from '@/simulation/environment/media'
import { createBuilding } from '@/buildings/factory'
import { setBuildingAt } from '@/world/grid'
import type { GameState } from '@/core/types/game'
import { createGame } from '@/core/state'
import { liquidAt, cellId, solid } from '@/world/space/geometry'
import { columnAt } from '@/world/space/surface'
import { setupStarterFactory } from '@/world/starter'
import { sandbox } from '../../scripts/empty-site'
import { initializeWatershed } from '@/world/watershed'
import { getLiquidTotal } from '@/simulation/fluid/properties'
import { stepSimulation } from '@/simulation/step'
import { recordLiquid, sampleLiquid, takeLiquid } from '@/simulation/space/matter'
import { getObstacle, getBuildingAt } from '@/world/grid'
import { stepLiquids } from '@/simulation/space/liquid'
import { restoreJson } from '@/persistence/json/restore'
import { serializeGame } from '@/persistence/json/serialize'
import { build, place } from '../../scripts/z-labs'
import { channelGate, dam, earthworks, pondStock, river, dig } from '../../scripts/watershed-sites'

const save = (g: GameState) => JSON.stringify(serializeGame(g))
function flow(g: GameState, seconds: number, full = false) {
  for (let i = 0; i < Math.round(30 * seconds); i++) {
    if (full) stepSimulation(g, 1 / 30)
    else stepLiquids(g, 1 / 30)
  }
}
function balance(g: GameState) {
  const s = g.world.space,
    h = s.hydrology!
  const all = [...s.liquids.values()].reduce((n, c) => n + c.liters, 0)
  const expected = Object.values(h.initial).reduce((n, v) => n + v, 0) + s.ledger.lakeIn - s.ledger.lakeOut
  return all + s.ledger.pipeOut - s.ledger.pipeIn + s.ledger.vaporized - s.ledger.condensed - expected
}

test('种子重建河槽、深潭、浅滩和原矿脉，初始水量独立，存档复原后不重复灌水', () => {
  for (const seed of ['F-2026', 'LAGOON', 'MOUNTAIN', 'FLOW-99']) {
    const g = createGame({ random: () => 0.5 })
    setupStarterFactory(g, seed, undefined, true, 1)
    const w = g.world,
      s = w.space,
      h = s.hydrology!
    const old = sandbox()
    setupStarterFactory(old, seed)
    expect(Object.values(w.ores).sort()).toEqual(Object.values(old.world.ores).sort())
    const depths = [...h.channel].map((id) => h.beds.get(id)!)
    expect([Math.min(...depths), Math.max(...depths)]).toEqual([1, 6])
    const columns = [1, 3, 6].map((depth) => {
      const xy = [...h.channel].find((id) => h.beds.get(id) === depth)!
      const c = columnAt(w, xy % 48, Math.floor(xy / 48))
      expect(c.bed).toBe(-depth)
      expect(c.depth).toBeGreaterThan(depth - 1)
      expect(c.depth).toBeLessThan(depth)
      return c.depth
    })
    expect(columns[2]! - columns[0]!).toBeGreaterThan(4)
    expect(g.economy.deliveredFluids).toEqual({})
    expect(s.materials.in).toEqual({})
    expect(s.ledger.excavated).toEqual(0)
    expect(balance(g)).toBeCloseTo(0, 6)
    flow(g, 0.2)
    const copy = restoreJson(save(g))
    expect(copy.world.ores).toEqual(w.ores)
    expect(copy.world.obstacles).toEqual(w.obstacles)
    expect(copy.world.space.hydrology).toEqual(h)
    expect(copy.world.space.liquids).toEqual(s.liquids)
    expect(balance(copy)).toBeCloseTo(0, 6)
  }
})

test('A 真实河岸引水，拦截、抽低至泵口吸空、开闸恢复，累计收支守恒', { timeout: 240000 }, () => {
  const g = river(100),
    w = g.world,
    s = w.space
  g.runtime.creativeMode = false
  g.economy.coins = 144
  const { pool, ditch } = earthworks(g)
  expect([pool.cost, ditch!.cost, g.economy.coins]).toEqual([24, 2, 118])
  expect(pondStock(g)).toBe(0)
  expect(columnAt(w, 26, 31).bed).toBe(-2)
  flow(g, 90)
  const depth = columnAt(w, 28, 30).depth
  expect(depth).toBeGreaterThan(1.2)
  expect(depth).toBeLessThan(2)
  build(g, [channelGate])
  const before = pondStock(g)
  flow(g, 2)
  expect(pondStock(g)).toBeCloseTo(before, 7)
  g.runtime.creativeMode = true
  const tank = place(g, 15, 10, 0, 'tank')
  const pump = place(g, 14, 10, 0, 'pump')
  if (tank.type !== 'tank' || pump.type !== 'pump') throw Error('缺少泵或接收罐')
  place(g, 14, 9, 0, 'terminal')
  place(g, 15, 9, 0, 'solar')
  flow(g, 2, true)
  expect(pump.lastWaterLS).toBeGreaterThan(0)
  flow(g, 26, true)
  expect(pump.lastWaterLS).toBeLessThan(0.1)
  expect(columnAt(w, 28, 30).depth).toBeLessThan(1.101)
  const stored = getLiquidTotal(tank.fluids)
  expect(stored).toBeGreaterThan(100)
  expect(s.ledger.pipeOut + pondStock(g)).toBeCloseTo(before, 3)
  expect(stored).toBeCloseTo(s.ledger.pipeOut, 2)
  expect(balance(g)).toBeCloseTo(0, 3)
  build(g, [{ action: 'remove', cell: channelGate.cell, dir: channelGate.dir }])
  flow(g, 12, true)
  expect(getLiquidTotal(tank.fluids)).toBeGreaterThan(stored + 5)
  expect(balance(g)).toBeCloseTo(0, 3)
})

test('河床疏浚只新增空腔，有限湖泊无边界输入，切层不会生成第二份液体', () => {
  const g = river(),
    w = g.world,
    s = w.space,
    h = s.hydrology!
  const xy = [...h.beds.keys()].find((i) => !h.channel.has(i) && h.beds.get(i)! >= 2)!
  const x = xy % 48,
    y = Math.floor(xy / 48)
  const bed = -h.beds.get(xy)!
  const id = cellId(x, y, bed - 1)
  expect(solid(w, id)).toBe(true)
  const before = columnAt(w, x, y).depth
  build(g, [dig(x, y, bed - 1)])
  expect(liquidAt(s, id)).toBe(0)
  expect(columnAt(w, x, y).depth).toBeCloseTo(before, 7)
  flow(g, 0.2)
  expect(liquidAt(s, id)).toBeGreaterThan(0)
  expect(balance(g)).toBeCloseTo(0, 5)
  expect(restoreJson(save(g)).world.space.changed.has(id)).toBe(true)
})

test('水域配置为其他液体后，按同一套输运、计量与存档规则流动', () => {
  const g = sandbox()
  initializeWatershed(g, 'new', { hexadecane: 1 })
  flow(g, 1)
  const s = g.world.space
  expect(s.materials.in.hexadecane).toBeGreaterThan(0)
  expect(s.materials.out.hexadecane).toBeGreaterThan(0)
  expect(s.materials.in.water).toBeUndefined()
  expect(balance(g)).toBeCloseTo(0, 6)
  expect(restoreJson(save(g)).world.space.hydrology?.initial).toEqual(s.hydrology?.initial)
})

test('封堵实测河槽后，上游水位升高、下游退水、漫岸改道，开口恢复', { timeout: 240000 }, () => {
  const g = river()
  const w = g.world
  const walls = dam(g)
  const at = (x: number, y: number) => columnAt(w, x, y).top
  const low = at(39, 42),
    high = at(43, 39)
  flow(g, 210)
  expect(at(43, 39)).toBeGreaterThan(high + 0.04)
  expect(at(39, 42)).toBeLessThan(low - 0.03)
  expect([...w.space.liquids.keys()].some((id) => id < 2304)).toBe(true)
  expect(balance(g)).toBeCloseTo(0, 4)
  build(
    g,
    walls.map(({ cell, dir }) => ({ action: 'remove', cell, dir })),
  )
  const crest = at(43, 39)
  flow(g, 4)
  expect(at(43, 39)).toBeLessThan(crest)
  expect(balance(g)).toBeCloseTo(0, 4)
})

test('有限浅湖隔离后抽干，无自动补水。回填岸边或在原水面铺板均可承载生产线并重新读档', () => {
  const g = river(100),
    s = g.world.space,
    h = s.hydrology!
  const x = 19,
    y = 34,
    bed = cellId(x, y, -1),
    xy = cellId(x, y, 0)
  expect(h.channel.has(xy)).toBe(false)
  expect(h.beds.get(xy)).toBe(1)
  expect(h.boundaries.some((b) => b.xy === xy)).toBe(false)
  expect(getObstacle(g, x, y)).toBe('water')
  const walls = ([0, 1, 2, 3] as const).map((dir) => ({
    action: 'panel' as const,
    cell: bed,
    dir,
    material: 'iron' as const,
    fitting: 'wall' as const,
  }))
  build(g, walls)
  const water = sampleLiquid(s, bed)!
  const extracted = takeLiquid(g, bed, water, 100)
  recordLiquid(s, 'out', water.fluids, extracted, water.liters, water.temp)
  expect(extracted).toBeCloseTo(84, 5)
  flow(g, 6, true)
  expect(liquidAt(s, bed)).toBe(0)
  expect(balance(g)).toBeCloseTo(0, 6)
  for (const deck of [true, false]) {
    const site = restoreJson(save(g))
    build(site, [
      deck
        ? { action: 'panel', cell: xy, dir: 5, material: 'iron', fitting: 'wall' }
        : { action: 'fill', cell: bed },
    ])
    expect(getObstacle(site, x, y)).toBeNull()
    place(site, x - 14, y - 20, 0, 'pipe')
    const reload = restoreJson(save(site))
    expect(getBuildingAt(reload, x, y)?.type).toBe('pipe')
    expect(solid(reload.world, bed)).toBe(!deck)
    expect(liquidAt(reload.world.space, bed)).toBe(0)
  }
})

test('岸边回排按实际开口、组分与库存结算，人工池能接收，地板和侧墙能阻断', () => {
  const g = river(100)
  const s = g.world.space
  const id = cellId(25, 30, 0),
    bed = cellId(25, 30, -1)
  expect(returnWater(g, 25, 30, { water: 4 }, 4, 25)).toBe(0)
  build(g, [dig(25, 30, -1)])
  const cover = restoreJson(save(g))
  build(
    cover,
    [id - 1, id].map((cell) => ({ action: 'panel', cell, dir: 5, fitting: 'wall', material: 'iron' })),
  )
  expect(returnWater(cover, 25, 30, { water: 4 }, 4, 25)).toBe(0)
  const pipe = createBuilding('pipe', 1)
  pipe.fluids = { water: 35, ch3oh: 35 }
  pipe.temp = 45
  const trap = createBuilding('steam_trap', 1)
  setBuildingAt(g, 23, 30, pipe)
  setBuildingAt(g, 24, 30, trap)
  const wall = { cell: id, dir: 3 as const }
  build(g, [{ action: 'panel', ...wall, material: 'iron', fitting: 'wall' }])
  stepTrap(g, 24, 30, trap, 0.1)
  expect(getLiquidTotal(pipe.fluids)).toBe(70)
  expect(liquidAt(s, bed)).toBe(0)
  build(g, [{ action: 'remove', ...wall }])
  stepTrap(g, 24, 30, trap, 0.1)
  expect(getLiquidTotal(pipe.fluids)).toBeCloseTo(45)
  expect(g.world.boundaryFlow.returnL).toBeCloseTo(25)
  expect(liquidAt(s, bed)).toBeCloseTo(25)
  const returned = sampleLiquid(s, bed)!
  expect(returned.fluids.ch3oh).toBeCloseTo(12.5)
  expect(returned.temp).toBeCloseTo(45)
  expect(balance(g)).toBeCloseTo(0, 7)
})
