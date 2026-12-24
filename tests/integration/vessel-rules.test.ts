import { expect, test, vi } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { getChamberStats } from '@/buildings/chambers'
import { vessels, exchangerWall, type Wall } from '@/data/vessels'
import { stepReservoir } from '@/simulation/fluid/tank'
import { stepChamber } from '@/simulation/thermal/chamber'
import { throughWall } from '@/simulation/thermal/wall'
import { stepTrap } from '@/simulation/fluid/trap'
import { pumpWater } from '@/simulation/fluid/pump'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { sampleMedium } from '@/simulation/environment/media'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { experiment, checkpoint } from './experiment'

vi.mock('@/data/solutions', async (original) => {
  const data = await original<typeof import('@/data/solutions')>()
  return {
    ...data,
    SOLUTIONS: {
      ...data.SOLUTIONS,
      test_brine: { ...data.SOLUTIONS.feso4, formula: 'X(aq)', name: '测试盐水' },
    },
  }
})
vi.mock('@/data/species', async (original) => {
  const data = await original<typeof import('@/data/species')>()
  return {
    ...data,
    SUBSTANCES: {
      ...data.SUBSTANCES,
      test_liquid: {
        ...data.SUBSTANCES.h2o,
        legacyBoilRule: undefined,
        name: '测试流体',
        liquid: { key: 'test_liquid', defaultTemp: 25 },
        gas: { key: 'test_vapor', defaultTemp: 110 },
      },
    },
  }
})

test('两个密封容积与一面导热壁组成夹套容器，断开再接通时仅改变热流', () => {
  function jacket(wall?: Wall) {
    const core = createBuilding('tank', 0)
    const outer = createBuilding('tank', 0)
    core.fluids = { water: 1.5, so2: 400, o2: 200 }
    outer.fluids = { test_brine: 10 }
    outer.temp = 80
    const spec = { ...vessels.tank, capacityL: 900, contactArea: 1.5 }
    let heat = 0
    for (let i = 0; i < 10; i++) {
      stepReservoir(core, 0.05, spec)
      stepReservoir(outer, 0.05, { ...vessels.tank, capacityL: 200 })
      const q = throughWall(
        { temp: core.temp, capacity: core.thermal!.capacity },
        { temp: outer.temp, capacity: outer.thermal!.capacity },
        wall,
        0.05,
      )
      core.temp = q.first
      outer.temp = q.second
      heat += q.heat
    }
    expect(core.fluids.test_brine).toBeUndefined()
    expect(core.fluids.h2so4).toBeGreaterThan(0)
    expect(core._capL).toBe(900)
    expect(outer.fluids).toEqual({ test_brine: 10 })
    expect(core.thermal?.kinetics?.area).toBe(1.5)
    return { core, outer, heat }
  }
  const connected = jacket(exchangerWall),
    separate = jacket()
  expect(connected.heat).toBeLessThan(0)
  expect(separate.heat).toBe(0)
  expect(connected.core.temp).toBeGreaterThan(separate.core.temp)
  expect(connected.outer.temp).toBeLessThan(separate.outer.temp)
  const a = separate.core.temp,
    b = separate.outer.temp
  const resumed = throughWall(
    { temp: a, capacity: separate.core.thermal!.capacity },
    { temp: b, capacity: separate.outer.thermal!.capacity },
    exchangerWall,
    0.1,
  )
  expect(resumed.first).toBeGreaterThan(a)
  expect(resumed.second).toBeLessThan(b)
})

test('新增溶液经排液口进入自然水域并由原有泵重新抽入，补给仅计实际流量', () => {
  const { g, x, y } = experiment()
  g.world.obstacles[x + 2 + ',' + y] = 'water'
  const trap = createBuilding('steam_trap', 1)
  const source = createBuilding('pipe', 1)
  source.fluids = { test_brine: 50 }
  const pump = Object.assign(createBuilding('pump', 1), { powered: true, powerRatio: 1 })
  const out = createBuilding('pipe', 1)
  setBuildingAt(g, x, y, source)
  setBuildingAt(g, x + 1, y, trap)
  setBuildingAt(g, x + 2, y, pump)
  setBuildingAt(g, x + 3, y, out)
  stepTrap(g, x + 1, y, trap, 0.1)
  expect(g.world.boundaryFlow.returnL).toBe(25)
  const fraction = sampleMedium(g, x + 2, y, true).fractions.test_brine!
  expect(fraction).toBeGreaterThan(0.01)
  pumpWater(g, 0.2)
  expect(out.fluids.test_brine).toBeCloseTo(fraction * getFluidTotal(out.fluids))
  expect(g.world.boundaryFlow.waterL).toBeCloseTo(getFluidTotal(out.fluids))
  const used = g.world.boundaryFlow.waterL
  out.closedMask = 15
  pumpWater(g, 0.2)
  expect(g.world.boundaryFlow.waterL).toBe(used)
})

test('旧炉腔接收新增工质，按潜热连续汽化并受排气空间限制，不套用水的反应名', () => {
  const { g, x, y } = experiment()
  const b = createBuilding('smelter', 1)
  b.chamberTemp = 180
  b.targetTempC = 0
  setBuildingAt(g, x, y, b)
  const inlet = createBuilding('pipe', 1)
  inlet.fluids = { test_liquid: 1 }
  setBuildingAt(g, x - 1, y, inlet)
  const stats = getChamberStats(g, x, y)
  b.gasOutBuf = { n2: stats.gasOutBlock }
  stepChamber(g, x, y, b, 0.1)
  expect(b.liquidFeed?.test_liquid).toBeCloseTo(0.2)
  expect(b.boilingNow).toBe(false)
  b.gasOutBuf = {}
  stepChamber(g, x, y, b, 0.1)
  expect(b.gasOutBuf.test_vapor).toBeGreaterThan(0)
  expect(b.gasOutBuf.steam).toBeUndefined()
  expect(b.boilingLiquid).toBe('test_liquid')
  expect(b.lastRuleId).toBeNull()
  expect(b.thermal?.phase).toBeLessThan(0)
  expect(
    inlet.fluids.test_liquid! + b.liquidFeed!.test_liquid! + b.gasOutBuf.test_vapor! / 1358.7,
  ).toBeCloseTo(1)
})

test('直接推料按最紧张的组分等比例缩放，不兼容混合物整股留在上游', () => {
  const { g, x, y } = experiment()
  const b = createBuilding('smelter', 1)
  setBuildingAt(g, x, y, b)
  b.waterInL = 2.4
  const push = (m: Record<string, number>) => pushFluidToTarget(g, x, y, 1, m, getFluidTotal(m), 25)
  expect(push({ water: 1, test_brine: 1 })).toBe(0)
  expect(b.waterInL).toBe(2.4)
  expect(push({ water: 1, ch3oh: 3 })).toBeCloseTo(0.4)
  expect(b.waterInL).toBeCloseTo(2.5)
  expect(b.ch3ohInL).toBeCloseTo(0.3)
  expect(push({ n2: 100, o2: 30 })).toBe(130)
  expect(b.gasesIn).toEqual({ n2: 100, o2: 30 })
  const cell = createBuilding('cell', 1)
  setBuildingAt(g, x, y, cell)
  expect(push({ n2: 1, o2: 2 })).toBe(0)
  expect(cell.gasIn).toEqual({})
  cell.gasIn.h2 = 1599
  expect(push({ h2: 10, o2: 5 })).toBeCloseTo(1.5)
  expect(cell.gasIn).toEqual({ h2: 1600, o2: 0.5 })
  expect(push({ water: 1, o2: 1 })).toBe(0)
})

test('两种存档保留额外进料、床层余量、直接进气的温压和转子余功', async () => {
  const { g, x, y } = experiment()
  const b = createBuilding('furnace', 1)
  b.surfaceStock = { iron_ore: 0.123456 }
  b.liquidFeed = { liquid_so2: 0.4321 }
  b.ch3ohInL = 0.00092
  b.gasesIn = { n2: 0.003 }
  setBuildingAt(g, x, y, b)
  const rotor = createBuilding('turbine', 1)
  rotor.smoothKW = 7.13
  rotor.inTemp = 107.125
  rotor.inFluids = { n2: 3.515 }
  rotor.inPress = 1.2
  setBuildingAt(g, x + 2, y, rotor)
  for (const state of await checkpoint(g)) {
    expect(getBuildingAt(state, x, y)).toMatchObject({
      surfaceStock: b.surfaceStock,
      liquidFeed: b.liquidFeed,
      ch3ohInL: b.ch3ohInL,
      gasesIn: b.gasesIn,
    })
    expect(getBuildingAt(state, x + 2, y)).toMatchObject({
      smoothKW: rotor.smoothKW,
      inTemp: rotor.inTemp,
      inFluids: rotor.inFluids,
      inPress: rotor.inPress,
    })
  }
})
