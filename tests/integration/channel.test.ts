import { expect, test } from 'vitest'
import { COLS } from '@/data/balance'
import { createGame } from '@/core/state'
import { restoreJson } from '@/persistence/json/restore'
import { serializeGame } from '@/persistence/json/serialize'
import { readAir, setAirStock, scaleMixture } from '@/simulation/environment/air'
import { fluidEnthalpy } from '@/simulation/fluid/balance'
import { liquidHead } from '@/simulation/fluid/liquids'
import { stepSimulation } from '@/simulation/step'
import { detailedCells, stepChannels, surfaceContacts } from '@/simulation/space/channel'
import { injectColumn, planInlet, surface } from '@/simulation/space/liquid'
import { addLiquid } from '@/simulation/space/matter'
import { stepSpatialHeat } from '@/simulation/space/thermal'
import { cellId, gasVolume, liquidAt, siteOf, UP } from '@/world/space/geometry'
import { shell } from '@/world/space/edit'
import { initializeWatershed } from '@/world/watershed'
import { setupStarterFactory } from '@/world/starter'
import { earthworks, river } from '../../scripts/watershed-sites'
import { at, build, lab } from '../../scripts/z-labs'
import { ventilatedRoom } from '../support/ventilated-room'

test('浅水层在四个方向上同时流过层界，溶质、热量和载液逐项守恒，表层仍能析气', () => {
  const g = river(100)
  earthworks(g, false)
  const w = g.world,
    s = w.space
  const lower = cellId(26, 31, -2),
    top = cellId(26, 31, -1),
    empty = cellId(27, 31, -2)
  addLiquid(s, lower, { water: 99.7, carbonated_water: 0.3 }, 25.01)
  addLiquid(s, top, { water: 0.3 }, 25)
  addLiquid(s, cellId(26, 30, -2), { water: 10 }, 25)
  function totals() {
    let water = 0,
      gas = 0,
      heat = 0,
      maximum = 0
    for (const [id, c] of s.liquids) {
      const { x, y } = siteOf(id)
      if (x < 25 || x > 28 || y < 30 || y > 32) continue
      maximum = Math.max(maximum, c.liters)
      for (const l of c.layers) {
        heat += fluidEnthalpy(l.fluids, l.temp)
        water += l.fluids.water ?? 0
        gas += l.fluids.carbonated_water ?? 0
      }
    }
    return { water, gas, heat, maximum }
  }
  const initial = totals()
  for (let step = 0; step < 20; step++) {
    stepChannels(w, 1 / 30)
    const current = totals()
    expect(current.gas).toBeCloseTo(0.3, 9)
    expect(current.water).toBeCloseTo(110, 9)
    expect(current.heat).toBeCloseTo(initial.heat, 6)
    expect(current.maximum).toBeLessThanOrEqual(100)
  }
  expect(detailedCells(s, false)).not.toContain(lower)
  expect(liquidAt(s, top)).toBe(0)
  expect(s.liquids.get(empty)!.layers[0]!.fluids.carbonated_water).toBeGreaterThan(0)
  expect(surfaceContacts(s)).toContain(lower)
  stepSpatialHeat(g, 1 / 30)
  expect(s.materials.released.co2).toBeGreaterThan(0)
})

test('有顶板、热液、浓溶液和受污染的河段均逐格求解，室外微量气体与焓记入边界', () => {
  const g = river(100)
  earthworks(g, false)
  const w = g.world,
    s = w.space,
    atm = w.atmosphere
  const [open, hot, rich, smoky, roof] = [25, 26, 27, 28, 25].map((x, i) =>
    cellId(x, i === 4 ? 32 : 30, -2),
  ) as [number, number, number, number, number]
  build(g, [
    { action: 'panel', cell: roof, dir: 3, material: 'iron', fitting: 'wall' },
    { action: 'panel', cell: roof, dir: UP, material: 'iron', fitting: 'wall' },
  ])
  // First replace the vacuum of the freshly excavated pit. Only the
  // following exchange belongs to the measured steam sample.
  stepChannels(w, 1 / 30)
  addLiquid(s, rich, { water: 49, carbonated_water: 1 }, 25)
  addLiquid(s, hot, { water: 50 }, 70)
  for (const id of [open, smoky, roof]) addLiquid(s, id, { water: 50 }, 25)
  const background = scaleMixture(atm.map.base.fractions, 50)
  const trace = { ...background, steam: 0.02 }
  setAirStock(g, open, trace, 25.01)
  setAirStock(g, smoky, { ...background, steam: 4 }, 25)
  setAirStock(g, roof, trace, 25.01)
  const before = s.ledger.atmosphericHeat
  stepChannels(w, 1 / 30)
  const slow = detailedCells(s, false)
  expect(slow).not.toContain(open)
  expect(slow).toEqual(expect.arrayContaining([hot, rich, smoky, roof]))
  expect(w.media.has(open)).toBe(false)
  expect(atm.exported.steam).toBeCloseTo(0.02, 9)
  expect(s.ledger.atmosphericHeat - before).toBeCloseTo(
    fluidEnthalpy(background, 25) - fluidEnthalpy(trace, 25.01),
    9,
  )
  expect(readAir(g, smoky).amountSL).toBeCloseTo(54, 9)
  expect(readAir(g, roof).amountSL).toBeCloseTo(50.02, 9)
})

test('低位进液的同一次冲程能越过满层，余量受供料、压头与中隔板约束', () => {
  for (const closed of [true, false]) {
    const g = lab(100),
      s = g.world.space,
      base = at(),
      next = at(0, 0, 1)
    build(g, shell(base, 2, 1, 3))
    if (closed) build(g, [{ action: 'panel', cell: base, dir: UP, fitting: 'wall', material: 'iron' }])
    addLiquid(s, base, { water: 99.99 }, 25)
    const feed = { water: 2.5 }
    const column = surface(g, base)
    const room = (abs: number) => planInlet(g, column, abs, liquidHead(feed)).room
    expect(room(column.head + 1e-7)).toBeCloseTo(0.01, 7)
    if (closed) expect(room(4)).toBeCloseTo(0.01, 7)
    else expect(room(4)).toBeGreaterThan(2.5)
    const moved = injectColumn(g, base, feed, 25, 4, 20)
    expect(moved).toBeCloseTo(closed ? 0.01 : 2.5, 8)
    expect(s.ledger.pipeIn).toBeCloseTo(moved, 8)
    expect(liquidAt(s, base)).toBeCloseTo(100, 8)
    expect(liquidAt(s, next)).toBeCloseTo(closed ? 0 : 2.49, 8)
  }
})

test.each([false, true])(
  '双层厂房与河道共同运行后可读档，只有满格浮点尾差可归零，真实超容仍被拒绝 · 米制 %s',
  (metric) => {
    const g = createGame({ random: () => 0.5 })
    setupStarterFactory(g, 'F-2026', ventilatedRoom(), metric)
    if (!metric) initializeWatershed(g, 'new')
    const run = restoreJson(JSON.stringify(serializeGame(g)))
    for (let i = 0; i <= 45; i++) stepSimulation(run, 1 / 30)
    // At this instant x=29 is full in the legacy room but has a small real
    // gas pocket in the metric reach. Preserve that pocket across a reload.
    const id = cellId(metric ? 27 : 29, 36, -2)
    expect(liquidAt(run.world.space, id)).toBeCloseTo(metric ? 2250 : 1800, 8)
    const raw = () => JSON.stringify(serializeGame(run))
    const resumed = restoreJson(raw())
    expect(resumed.world.atmosphere.map.layers).toBe(2)
    if (metric) {
      const adjacent = cellId(29, 36, -2)
      const gas = readAir(run, adjacent)
      expect(gas.volumeL).toBeGreaterThan(0.1)
      expect(gas.amountSL).toBeGreaterThan(0)
      expect(gas.volumeL + liquidAt(run.world.space, adjacent)).toBeCloseTo(2250, 9)
      expect(readAir(resumed, adjacent).amountSL).toBeCloseTo(gas.amountSL, 9)
      expect(readAir(resumed, adjacent).pressure).toBeCloseTo(gas.pressure, 9)
    }
    setAirStock(run, id, { n2: 2.2737367544323206e-13 }, 25)
    expect(readAir(restoreJson(raw()), id).amountSL).toBe(0)
    // Legacy two-storey snapshots included a pin after an equal-volume
    // swap and the tail of a rejected simultaneous flow respectively.
    for (const trace of [2.2737367544323206e-12, 1.2978066853716434e-8]) {
      setAirStock(run, id, { n2: trace }, 25)
      expect(readAir(restoreJson(raw()), id).amountSL).toBe(0)
    }
    setAirStock(run, id, { n2: 1.01e-7 }, 25)
    expect(() => restoreJson(raw())).toThrow('没有可用气相容积')
    setAirStock(run, id, { n2: 1e-4 }, 25)
    expect(() => restoreJson(raw())).toThrow('没有可用气相容积')
  },
)

test('T10/T14 跨层换液和多股退流不会把微量空气封在已满的液格中', () => {
  const g = createGame({ random: () => 0.5 })
  setupStarterFactory(g, 'F-2026', ventilatedRoom(), true)
  const run = restoreJson(
    JSON.stringify({
      ...serializeGame(g),
      buildings: [
        { t: 'vent', x: 25, y: 23, d: 1 },
        { t: 'tank', x: 26, y: 23, d: 1, fl: { c: 60, fm: { co2: 4000 } } },
        { t: 'furnace', x: 25, y: 24, d: 1 },
      ],
    }),
  )
  const w = run.world
  w.grid[23]![25]!.highPort = true
  const trapped: number[] = []
  for (let step = 1; step <= 152; step++) {
    stepSimulation(run, 1 / 30)
    for (const [id, gas] of w.media) {
      if (gas.amountSL && w.space.liquids.has(id) && gasVolume(w, id) === 0) trapped.push(id)
    }
    if (step === 74 || step === 152) {
      const resumed = restoreJson(JSON.stringify(serializeGame(run)))
      expect(resumed.world.grid[23]![25]!.highPort).toBe(true)
      expect(resumed.world.space.liquids.size).toBe(w.space.liquids.size)
    }
  }
  expect(trapped).toEqual([])
})

test('同层四面来流合并后，各方向溶质量与显热仍按真实来量计入', () => {
  const g = river(2250)
  earthworks(g, false)
  const s = g.world.space,
    id = cellId(26, 31, -2)
  const stock = (x: number, y: number, share: number, temp: number, liters = 1300) => {
    addLiquid(s, cellId(x, y, -2), { water: liters * (1 - share), carbonated_water: liters * share }, temp)
  }
  stock(26, 31, 0.001, 25, 200)
  stock(25, 31, 0.0015, 24.99)
  stock(27, 31, 0.002, 25.008)
  stock(26, 30, 0.0025, 25.005)
  stock(26, 32, 0.003, 24.995)
  const before = new Map(s.liquids)
  stepChannels(g.world, 1 / 30)
  const center = s.liquids.get(id)!.layers[0]!
  const faces = s.currents.get(id)!.faces!
  const original = before.get(id)!.layers[0]!
  let energy = fluidEnthalpy(original.fluids, original.temp)
  let solute = original.fluids.carbonated_water!
  let volume = original.liters
  for (const [d, offset] of [-COLS, 1, COLS, -1].entries()) {
    const amount = faces[d]! / 30
    expect(amount).toBeGreaterThan(0)
    const from = before.get(id + offset)!.layers[0]!
    const fraction = amount / from.liters
    energy += fluidEnthalpy(from.fluids, from.temp) * fraction
    solute += from.fluids.carbonated_water! * fraction
    volume += amount
  }
  expect(center.liters).toBeCloseTo(volume, 9)
  expect(center.fluids.carbonated_water).toBeCloseTo(solute, 9)
  expect(center.fluids.water).toBeCloseTo(volume - solute, 9)
  expect(fluidEnthalpy(center.fluids, center.temp)).toBeCloseTo(energy, 6)
})
