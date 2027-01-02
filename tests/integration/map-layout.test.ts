import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import type { GameState } from '@/core/types/game'
import { DIRECTIONS } from '@/core/directions'
import { COSTS } from '@/data/buildings'
import { DX, DY } from '@/data/balance'
import { setupStarterFactory } from '@/world/starter'
import { keyOf, parseKey, getBuildingAt } from '@/world/grid'
import { demolishAt, placeAt } from '@/world/placement'
import { demolishBox } from '@/world/selection'
import { stepSimulation } from '@/simulation/step'
import { checkpoint } from './experiment'

function factory(seed: string, version: 1 | 2 = 2) {
  const g = createGame()
  setupStarterFactory(g, seed, undefined, true, version)
  return g
}

function veins(g: GameState) {
  const ores = g.world.ores,
    remaining = new Set(Object.keys(ores)),
    sizes: number[] = []
  for (const key of remaining) {
    remaining.delete(key)
    const queue = [key]
    for (const tile of queue) {
      const [x, y] = parseKey(tile)
      for (const d of DIRECTIONS) {
        const next = keyOf(x + DX[d], y + DY[d])
        if (ores[next] === ores[key] && remaining.delete(next)) queue.push(next)
      }
    }
    sizes.push(queue.length)
  }
  return sizes
}

function ruins(g: GameState) {
  return g.world.grid.flatMap((row, y) =>
    row.flatMap((b, x) => (b?.relic ? [{ x, y, type: b.type, dir: b.dir, site: b.relic }] : [])),
  )
}

test('种子地图保留近矿和铁矿产线，矿脉远离水域，遗址在开局区以外', () => {
  const samples = Number(process.env.MAP_SAMPLES ?? 12)
  const old: number[] = [],
    current: number[] = []
  for (let i = 0; i < samples; i++) {
    const seed = i ? 'works-' + i : 'F-2026'
    const original = factory(seed, 1)
    const g = factory(seed)
    const w = g.world
    expect(w.obstacles).toEqual(original.world.obstacles)
    expect(w.hubOrigin).toEqual(original.world.hubOrigin)
    const sizes = veins(g)
    old.push(...veins(original))
    current.push(...sizes)
    expect(sizes.length, seed).toBeGreaterThanOrEqual(11)
    expect(sizes.length).toBeLessThanOrEqual(13)
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(6)
    const distance = (x: number, y: number) => Math.hypot(x - w.hubOrigin.x - 1.5, y - w.hubOrigin.y - 1.5)
    const near = new Set<string>()
    for (const [key, ore] of Object.entries(w.ores)) {
      if (w.obstacles[key] || w.hubTiles.has(key)) throw Error(seed + ' ' + key)
      if (distance(...parseKey(key)) <= 11) near.add(ore)
    }
    for (const ore of ['iron_ore', 'copper_ore', 'coal']) expect(near.has(ore), seed + ore).toBe(true)
    expect(Object.values(w.ores)).toContain('galena_ore')
    expect(
      w.grid.flat().some((b) => b?.type === 'miner' && b.powered),
      seed,
    ).toBe(true)
    const parts = ruins(g)
    expect(new Set(parts.map((p) => p.site)).size, seed).toBe(3)
    expect(
      parts.every(({ x, y }) => distance(x, y) > 10 && !w.obstacles[keyOf(x, y)] && !w.ores[keyOf(x, y)]),
    ).toBe(true)
  }
  const average = (sizes: number[]) => sizes.reduce((a, b) => a + b, 0) / sizes.length
  expect(current.length).toBeLessThan(old.length * 0.5)
  expect(average(current)).toBeGreaterThan(average(old))
  if (process.env.MAP_SAMPLES)
    console.log(
      '样本',
      samples,
      '原版与新版',
      [old, current].map((a) => [a.length / samples, average(a), a.reduce((s, n) => s + n, 0) / samples]),
    )
}, 180000)

test('旧档沿用旧矿位，拆掉遗址后两种存档均不会补建，也不白送拆除收入', async () => {
  for (const version of [1, 2] as const) {
    const g = factory('F-2026', version)
    if (version === 2) {
      expect(ruins(factory('F-2026'))).toEqual(ruins(g))
      const tank = ruins(g).find((p) => p.type === 'tank')!
      const pipe = ruins(g).find((p) => p.type === 'pipe')!
      const belt = ruins(g).find((p) => p.type === 'belt')!
      expect(demolishAt(g, tank.x, tank.y)).toBe(true)
      expect(demolishBox(g, { x1: pipe.x, y1: pipe.y, x2: pipe.x, y2: pipe.y })).toMatchObject({
        totalRefund: 0,
      })
      expect(g.economy.coins).toBe(120)
      expect(placeAt(g, belt.x, belt.y, 'storage', belt.dir)).toBe(true)
      expect(g.economy.coins).toBe(120 - COSTS.storage)
      expect(getBuildingAt(g, belt.x, belt.y)?.relic).toBeUndefined()
    } else expect(ruins(g)).toHaveLength(0)
    for (const copy of await checkpoint(g)) {
      expect(copy.world.ores).toEqual(g.world.ores)
      expect(copy.world.obstacles).toEqual(g.world.obstacles)
      expect(ruins(copy)).toEqual(ruins(g))
      expect(copy.economy.coins).toBe(g.economy.coins)
    }
  }
})

test('补一段传送带启动旧货站，原有缓存箱和分流器按正常规则工作', () => {
  const g = factory('F-2026')
  const splitter = ruins(g).find((p) => p.type === 'splitter')!
  const { x, y, dir } = splitter
  const dx = DX[dir],
    dy = DY[dir]
  const input = getBuildingAt(g, x - 4 * dx, y - 4 * dy)
  if (input?.type !== 'storage') throw Error('缺少进料箱')
  input.items.push({ type: 'copper_ore', temp: 25 }, { type: 'copper_ore', temp: 25 })
  const delivered = () =>
    ruins(g)
      .filter((p) => p.site === 'depot')
      .map((p) => getBuildingAt(g, p.x, p.y))
      .filter((b) => b !== input && b?.type === 'storage' && b.items.length > 0).length
  for (let i = 0; i < 90; i++) stepSimulation(g, 1 / 30)
  expect(delivered()).toBe(0)
  expect(placeAt(g, x - 2 * dx, y - 2 * dy, 'belt', dir)).toBe(true)
  for (let i = 0; i < 180; i++) stepSimulation(g, 1 / 30)
  expect(delivered()).toBe(2)
  expect(g.economy.deliveredCounts.iron_ore).toBeGreaterThan(0)
  expect(g.economy.deliveredCounts.copper_ore ?? 0).toBe(0)
}, 30000)

test('临水旧站接泵供电、补管后，水经过旧阀门流入储罐', () => {
  const g = factory('F-2026')
  const { x, y, dir } = ruins(g).find((p) => p.type === 'valve')!
  const dx = DX[dir],
    dy = DY[dir]
  g.runtime.creativeMode = true
  expect(placeAt(g, x - 4 * dx, y - 4 * dy, 'pump', dir)).toBe(true)
  expect(placeAt(g, x - 3 * dx - dy, y - 3 * dy + dx, 'terminal', 0)).toBe(true)
  expect(placeAt(g, x - 2 * dx - dy, y - 2 * dy + dx, 'solar', 0)).toBe(true)
  const tank = getBuildingAt(g, x + 2 * dx, y + 2 * dy)
  if (tank?.type !== 'tank') throw Error('缺少储罐')
  for (let i = 0; i < 60; i++) stepSimulation(g, 1 / 30)
  expect(tank.volL).toBe(0)
  expect(placeAt(g, x - dx, y - dy, 'pipe', dir)).toBe(true)
  for (let i = 0; i < 120; i++) stepSimulation(g, 1 / 30)
  expect(tank.fluids.water).toBeGreaterThan(0)
}, 30000)

test('炉房的残存传送带修好后可将煤送入燃料口', () => {
  const g = factory('F-2026')
  const { x, y, dir } = ruins(g).find((p) => p.type === 'furnace')!
  const dx = DX[dir],
    dy = DY[dir]
  const furnace = getBuildingAt(g, x, y)
  const belt = getBuildingAt(g, x - 3 * dx, y - 3 * dy)
  if (furnace?.type !== 'furnace' || belt?.type !== 'belt') throw Error('炉房缺件')
  furnace.burnEnabled = false
  belt.item = { type: 'coal', temp: 25, progress: 0, fromDir: (dir + 2) % 4, moved: false }
  for (let i = 0; i < 60; i++) stepSimulation(g, 1 / 30)
  expect(furnace.fuelBuf).toHaveLength(0)
  expect(placeAt(g, x - dx, y - dy, 'belt', dir)).toBe(true)
  for (let i = 0; i < 90; i++) stepSimulation(g, 1 / 30)
  expect(furnace.fuelBuf).toHaveLength(1)
}, 30000)
