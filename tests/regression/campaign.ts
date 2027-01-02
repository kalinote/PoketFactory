// npm run test:campaign. Full 30 Hz simulation, including the atmosphere.
// All machines are placed through the same map and budget checks as the player.
import { expect, it } from 'vitest'
import { createGame } from '@/core/state'
import { setupStarterFactory } from '@/world/starter'
import { placeAt, demolishAt, evaluatePlacement } from '@/world/placement'
import { getBuildingAt } from '@/world/grid'
import { isBuildable, type BuildingId } from '@/data/buildings'
import { DX, DY } from '@/data/balance'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building, Chamber, Direction } from '@/core/types/building'
import { setChamberPortRole } from '@/buildings/ports'
import { getMissionPower } from '@/progression/power'
import { stepSimulation } from '@/simulation/step'

// Keep the pre-watershed route reproducible, and exercise the same
// production goals against real finite intakes on a fresh map.
function campaign(rivers: boolean) {
  const g = createGame()
  // This recorded factory uses absolute positions on the original ore layout.
  setupStarterFactory(g, 'F-2026', undefined, rivers, 1)
  expect(!!g.world.space.hydrology).toBe(rivers)
  expect(g.economy.coins).toBe(120)

  function add<K extends BuildingId>(x: number, y: number, type: K, d = 1, props: Partial<Building<K>> = {}) {
    if (!isBuildable(type) || !placeAt(g, x, y, type, d))
      throw Error([x, y, type, evaluatePlacement(g, x, y, type).reason, g.economy.coins].join(' '))
    const b = getBuildingAt(g, x, y)
    if (!b || b.type !== type || b.legacy) throw Error('放置失败 ' + type)
    return Object.assign(b as Building<K>, props)
  }
  function cut(x: number, y: number) {
    expect(demolishAt(g, x, y)).toBe(true)
  }
  function ports(b: Chamber, gas: number, solid = -1, fuel = -1) {
    for (const d of DIRECTIONS)
      setChamberPortRole(b, d, d === gas ? 'gas' : d === solid ? 'solid' : d === fuel ? 'fuel' : 'in')
  }
  function run(seconds: number, filter?: (reading: ReturnType<typeof getMissionPower>) => boolean) {
    let streak = 0,
      longest = 0
    for (let i = 0; i < seconds * 30; i++) {
      stepSimulation(g, 1 / 30)
      if (filter) {
        streak = filter(getMissionPower(g)) ? streak + 1 : 0
        longest = Math.max(longest, streak)
      }
    }
    expect(g.economy.coins).toBeGreaterThanOrEqual(0)
    if (process.env.Z_METRICS === '1')
      console.info(
        'CAMPAIGN',
        JSON.stringify({
          rivers,
          seconds,
          stage: g.progress.stageIndex,
          coins: g.economy.coins,
          delivered: g.economy.deliveredCounts,
          liquids: g.economy.deliveredFluids,
          goals: g.progress.stageProg,
        }),
      )
    return longest / 30
  }
  function plant(
    x: number,
    y: number,
    d: Direction,
    mine: [number, number],
    pump: [number, number, number],
    terminal: [number, number],
    starter: [number, number],
  ) {
    ports(add(x, y, 'furnace', d, { backPressBar: 5 }), d, -1, rotate(d, 2))
    add(...mine, 'miner', d)
    add(pump[0], pump[1], 'pump', pump[2])
    add(...terminal, 'terminal')
    add(...starter, 'solar')
    add(x + DX[d], y + DY[d], 'turbine', d)
    add(x + DX[d] * 2, y + DY[d] * 2, 'vent')
  }

  // Copper starts on solar. A single solid belt carries both copper and FeO.

  run(10)
  add(18, 18, 'miner')
  add(18, 16, 'terminal')
  add(19, 16, 'solar')
  for (let x = 19; x < 21; x++) add(x, 18, 'belt')
  for (let y = 18; y <= 21; y++) add(21, y, 'belt', 2)
  expect(run(30, (p) => p.supply >= 40 && p.load > 0)).toBeGreaterThanOrEqual(8)
  expect(g.progress.stageIndex).toBe(1)
  cut(19, 18)
  ports(add(19, 18, 'smelter'), 0, 1)
  add(19, 17, 'vent')
  add(19, 19, 'intake', 0, { targetRpm: 2000 })
  add(20, 16, 'solar')
  add(21, 16, 'solar')
  run(50)
  expect(g.progress.stageIndex).toBe(2)
  expect(g.economy.deliveredCounts.copper_ingot).toBeGreaterThanOrEqual(6)

  // Two boiler lines remain self-sustaining with the starter panels removed.
  plant(12, 2, 2, [12, 1], [13, 2, 3], [11, 2], [11, 3])
  plant(17, 0, 1, [16, 0], [17, 2, 0], [18, 2], [18, 3])
  add(17, 1, 'pipe')
  run(20)
  cut(11, 3)
  cut(18, 3)
  expect(run(30, (p) => p.turbine >= 150)).toBeGreaterThanOrEqual(15)

  // Throttled water feed and 9 bar of back-pressure keep steam in contact with coal.

  add(30, 22, 'miner', 3)
  ports(add(25, 22, 'smelter', 3, { targetTempC: 1050, backPressBar: 9 }), 3)
  for (let x = 26; x <= 29; x++) add(x, 22, 'belt', 3)
  add(28, 20, 'terminal')
  add(30, 21, 'solar')
  add(31, 20, 'solar')
  add(27, 13, 'pump', 2)
  add(28, 13, 'terminal')
  add(28, 14, 'solar')
  for (let y = 14; y <= 20; y++) add(27, y, 'pipe', 2)
  add(26, 20, 'pipe', 3)
  add(25, 20, 'pipe', 3)
  add(25, 21, 'valve', 2, { flowRate: 0.15, open: true })
  run(100)
  expect(g.progress.stageIndex).toBe(3)
  for (const key of ['co', 'h2']) expect(g.economy.deliveredFluids[key]).toBeGreaterThanOrEqual(3000)
  // A divided cell supplies the iron reduction chamber. Melt iron, then add copper.

  add(18, 35, 'pump', 0)
  for (let y = 34; y >= 30; y--) add(18, y, 'pipe', 0)
  add(19, 30, 'pipe')
  add(20, 30, 'cell', 1, { cellMode: 'electrolysis' })
  add(20, 31, 'pipe', 2)
  add(19, 31, 'vent', 3)
  cut(21, 30)
  cut(21, 29)
  cut(21, 28)
  ports(add(21, 30, 'smelter', 0), 1, 0)
  add(22, 30, 'vent')
  add(19, 32, 'terminal')
  for (const x of [17, 19, 20]) add(x, 33, 'solar')
  add(17, 32, 'solar')
  add(19, 29, 'solar')
  add(20, 29, 'terminal')
  add(21, 29, 'belt', 0)
  cut(21, 27)
  ports(add(21, 28, 'smelter', 0, { targetTempC: 1800 }), 0)
  add(21, 27, 'caster', 0)
  add(22, 27, 'heat_exchanger', 1, { fluidClosedMask: 15 })
  add(19, 27, 'solar')
  run(70)
  expect(g.progress.stageProg.s4_cast).toBe(6)

  cut(20, 18)
  add(20, 18, 'storage', 1, { outMask: 6, portFilters: { 1: ['feo'], 2: ['copper_ingot'] } })
  for (let y = 19; y <= 26; y++) add(20, y, 'belt', 2)
  ports(add(20, 27, 'smelter', 1, { targetTempC: 1650 }), 1)
  run(80)
  expect(g.progress.stageIndex).toBe(4)
  // Oxidize galena. The second chamber takes the entire exhaust and water.

  add(14, 7, 'miner', 2)
  for (let y = 8; y <= 21; y++) add(14, y, 'belt', 2)
  for (let x = 14; x <= 17; x++) add(x, 22, 'belt')
  add(13, 9, 'terminal')
  add(12, 9, 'solar')
  ports(add(18, 22, 'smelter', 1, { targetTempC: 600 }), 1, 2)
  add(18, 21, 'intake', 2, { targetRpm: 2400 })
  add(18, 23, 'belt')
  add(19, 23, 'belt')
  for (const y of [22, 23]) add(20, y, 'bridge')
  ports(add(19, 22, 'smelter', 1, { targetTempC: 50 }), 1)
  add(16, 4, 'pump', 2)
  add(18, 4, 'terminal')
  add(19, 4, 'solar')
  for (let y = 5; y <= 20; y++) add(16, y, 'pipe', 2)
  for (let x = 17; x <= 19; x++) add(x, 20, 'pipe')
  add(19, 21, 'valve', 2, { flowRate: 0.5, open: true })
  add(17, 23, 'terminal')
  add(16, 23, 'solar')
  add(16, 24, 'solar')
  add(17, 24, 'solar')
  run(210)
  expect(g.progress.stageIndex).toBe(5)
  expect(g.economy.deliveredFluids.h2so4).toBeGreaterThanOrEqual(40)
  expect(g.economy.deliveredCounts.lead_ingot).toBeGreaterThanOrEqual(12)
  expect(g.progress.stageProg.s6_ch3oh).toBe(35)
  // Reuse the water line for shared electrolysis. Refit the casting line for cores.
  const before = { ...g.economy.deliveredFluids }

  cut(25, 22)
  for (let x = 26; x <= 30; x++) cut(x, 22)
  add(25, 22, 'cell', 3, { cellMode: 'electrolysis', divided: false })
  add(27, 21, 'solar')
  plant(11, 31, 3, [12, 31], [11, 35, 0], [10, 33], [9, 33])
  for (let y = 32; y <= 34; y++) add(11, y, 'pipe', 0)
  for (const [x, y] of [
    [21, 28],
    [21, 27],
    [20, 27],
    [22, 27],
    [20, 26],
    [19, 27],
  ] as const)
    cut(x, y)
  add(21, 28, 'splitter', 0)
  add(20, 28, 'assembler', 0, { recipe: 'circuit' })
  add(22, 28, 'assembler', 0, { recipe: 'gear' })
  add(20, 27, 'belt')
  add(22, 27, 'belt', 3)
  add(21, 27, 'assembler', 0, { recipe: 'core' })
  add(20, 26, 'belt', 3)
  add(19, 26, 'belt', 2)
  add(19, 27, 'belt', 2)
  add(19, 28, 'belt')
  add(23, 28, 'solar')
  add(22, 29, 'solar')
  add(23, 29, 'solar')
  add(23, 30, 'solar')
  expect(run(150, (p) => p.supply >= 450 && p.load >= 300)).toBeGreaterThanOrEqual(20)
  for (const key of ['h2', 'o2'])
    expect((g.economy.deliveredFluids[key] ?? 0) - (before[key] ?? 0)).toBeGreaterThanOrEqual(6000)
  expect(g.economy.deliveredCounts.core).toBeGreaterThanOrEqual(10)
  expect(g.progress.stageIndex).toBe(6)
}
it('从示范铁矿线起步，不选强化、不额外发放资金，完整通过六个主线阶段', () => campaign(false), 900000)
it('新水域 · 多层河床和有限取水下，按正式开局完成六阶段生产', () => campaign(true), 1800000)
