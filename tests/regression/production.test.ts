import { test, expect } from 'vitest'
import { createGame } from '@/core/state'
import { mulberry32 } from '@/core/random'
import { setupStarterFactory } from '@/world/starter'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { stepSimulation } from '@/simulation/step'
import { isPipeType } from '@/buildings/kinds'
import { createLegacyBuilding } from '@/buildings/factory'
import { buildCastMaterial } from '@/simulation/chemistry/materials'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { sampleAir } from '@/simulation/environment/air'
import { BLUEPRINTS } from '@/data/guide/blueprints'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import airCode from '../../docs/examples/air-enrichment.txt?raw'
import { runProductionLines, measureMembrane } from './production-lines'
import baseline from '../fixtures/v1/production.json'

// Preserve array order and field names. Fractional measurements (°C, bar,
// kW, litres, seconds) tolerate only sub-nanounit floating point drift.
function compare(value: unknown, expected: unknown, path: string) {
  if (
    typeof expected === 'number' &&
    (!Number.isInteger(expected) || path.includes('.pumping.') || path.endsWith('.pipeFlowLS'))
  ) {
    expect(value, path).toBeCloseTo(expected, 9)
  } else if (expected && typeof expected === 'object') {
    expect(value, path).not.toBeNull()
    expect(Array.isArray(value), path).toBe(Array.isArray(expected))
    expect(Object.keys(value as object).sort(), path).toEqual(Object.keys(expected).sort())
    for (const [key, target] of Object.entries(expected)) {
      compare((value as Record<string, unknown>)[key], target, path + '.' + key)
    }
  } else {
    expect(value, path).toBe(expected)
  }
}

test('六条产线的五个时间点沿用 v1 基准，校验热回流和电解产量', () => {
  const game = createGame({ random: mulberry32(462) })
  setupStarterFactory(game, 'F-2026')
  const actual = runProductionLines({
    ...game.world,
    createBuilding: createLegacyBuilding,
    buildCastMaterial,
    step: (dt: number) => stepSimulation(game, dt),
    recomputePowerGrid: () => recomputePowerGrid(game),
    progress: () => ({
      coins: game.economy.coins,
      counts: game.economy.deliveredCounts,
      stage: game.progress.stageProg,
      supply: game.world.powerState.totalSupply,
      demand: game.world.powerState.totalDemand,
    }),
  })
  // SIM-1 includes gas inventory and the in-flight batch in heat capacity.
  // SIM-6 turbine losses now warm the neighbouring boiler. Keep the v1
  // fixture intact and independently derive oxygen from the 2:1 gas ratio.
  // SIM-R2 converts shaft work before grid rounding. Work in excess of
  // the rotor rating now heats the turbine tile instead of vanishing.
  // ENV-4 transfers heat between the surface and the finite gas layer.
  // The three temperatures shift by <0.01 °C over these 240 steps.
  // Generated power, boiled volume and all six production yields are unchanged.
  const expected = structuredClone(baseline)
  const temperatures = [
    [795.7926184728965, 599.975083898388, 25],
    [759.2208163087358, 599.5408938098072, 599.9514410730266],
    [760.5414112290036, 598.3679899302667, 598.9299097345076],
    [763.8683903471468, 596.3531747516811, 597.2217440878165],
    [766.1263016153363, 589.7101219267698, 592.13604664748],
  ] as const
  // Only the pumping rig changes: 200 L/s, one initially empty pipe,
  // one closed tank. Compute tank stock independently from elapsed time.
  const pumpFrames = [
    [200 / 30, 0, 0, 0],
    [18, 0.26, 0.11, 180],
    [37.2, 0.55, 0.39, 192],
    [63.2, 0.9, 0.81, 108],
    [65.2, 2.8, 1.68, 300],
  ] as const
  for (const [i, frame] of expected.entries()) {
    const [stock, pressure, tankPressure, flow] = pumpFrames[i]!
    frame.pumping = [stock, pressure, (frame.tick * 200) / 30 - stock, tankPressure]
    frame.pipeFlowLS = flow
    const row = temperatures[i]
    if (!row) throw new Error('缺少温度基准')
    frame.smelting[0] = row[0]
    frame.steam[0] = row[1]
    frame.steam[4] = row[2]
    const [, hydrogen, oxygen] = frame.electrolysis as [number, { h2: number }, { o2: number }]
    oxygen.o2 = hydrogen.h2 / 2
  }
  compare(actual, expected, 'snapshot')
})

test('照膜分离蓝图连续取气，等渗透膜保留原比例，有选择性才富集，两端排气且断电后停机', async () => {
  const g = createGame({ random: () => 0.5 })
  await decodeAndApplySaveString(g, airCode.trim())
  const x = 20,
    y = 20
  const step = (dt: number) => stepSimulation(g, dt)
  for (const tile of BLUEPRINTS.membrane.tiles) {
    const machine = getBuildingAt(g, x + tile.c, y + tile.r)
    expect(machine?.type).toBe(tile.type)
    expect(machine?.legacy).toBeFalsy()
    // Blueprint arrows illustrate the flux. Plain pipes connect on all open faces.
    if (tile.dir !== undefined && !isPipeType(tile.type)) expect(machine?.dir).toBe(tile.dir)
  }
  recomputePowerGrid(g)
  const film = getBuildingAt(g, x + 4, y)
  if (film?.type !== 'membrane') throw Error('缺少膜')
  const read = (seconds: number) => measureMembrane(film, step, getFluidTotal, seconds)
  read(4)
  const local = sampleAir(g, x, y).fractions.o2 ?? 0
  const rich = read(8)
  expect(rich.rate).toBeGreaterThan(10)
  expect(rich.oxygen).toBeGreaterThan(local + 0.1)
  expect(rich.tail).toBeLessThan(local)
  film.film = 'plain'
  read(2)
  const plain = read(4)
  expect(plain.rate).toBeGreaterThan(1)
  expect(plain.oxygen).toBeCloseTo(local, 2)
  expect(plain.tail).toBeCloseTo(local, 2)
  for (const i of [0, 2]) setBuildingAt(g, x + i, y - 1, null)
  recomputePowerGrid(g)
  const hp = getBuildingAt(g, x + 3, y)
  if (hp?.type !== 'hp_pipe') throw Error('缺少高压管')
  const stock = getFluidTotal(hp.fluids)
  expect(read(1).rate).toBeGreaterThan(0)
  expect(getFluidTotal(hp.fluids)).toBeLessThan(stock)
  read(10)
  expect(read(3).rate).toBe(0)
})
