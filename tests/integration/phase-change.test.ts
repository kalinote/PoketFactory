import { expect, test } from 'vitest'
import { createBuilding, createLegacyBuilding } from '@/buildings/factory'
import { filterTankPortFluidMap, setPortFilterList } from '@/buildings/ports'
import { createGame } from '@/core/state'
import { FLUIDS, PHASE_PAIRS } from '@/data/fluids'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { loadGame, saveGame } from '@/persistence/local'
import { tryRemeltComposedSolids } from '@/simulation/chemistry/remelt'
import { resolveSubstanceId } from '@/simulation/chemistry/substances'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { transferFluids } from '@/simulation/fluid/flow'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import { exchangePhases, PHASE_RULES } from '@/simulation/fluid/phaseChange'
import { updatePressure } from '@/simulation/fluid/pressure'
import {
  getFluidPhasePoints,
  getGasTotal,
  getLiquidTotal,
  getTankVerticalLayers,
} from '@/simulation/fluid/properties'
import { stepTrap } from '@/simulation/fluid/trap'
import { stepVent } from '@/simulation/fluid/vent'
import { beginThermalStep, reactorCapacity } from '@/simulation/thermal/process'
import { getBuildingAt, makeEmptyGrid, setBuildingAt } from '@/world/grid'

function world() {
  const game = createGame()
  game.world.grid = makeEmptyGrid()
  initEnvTempGrid(game)
  return game
}

test('每组气液库存映射到同一物质，各方向都有可用的换算和潜热', () => {
  for (const { id, liquid, gas, slPerL, fusion, vaporization } of PHASE_RULES) {
    expect(resolveSubstanceId(liquid)).toBe(id)
    expect(resolveSubstanceId(gas)).toBe(id)
    expect(FLUIDS[liquid].kind).toBe('liquid')
    expect(FLUIDS[gas].kind).toBe('gas')
    for (const n of [slPerL, fusion, vaporization]) expect(n > 0 && Number.isFinite(n)).toBe(true)
  }
})

test.each(PHASE_RULES.filter((r) => r.id === 'h2o' || r.id === 'ch3oh'))(
  '$name 部分汽化吸热，冷凝放热，反向换算不积累误差',
  ({ liquid, gas, slPerL, vaporization }) => {
    const tank = createBuilding('tank', 0)
    const { boilC } = getFluidPhasePoints(liquid)
    tank.fluids = { [liquid]: 2 }
    const report = beginThermalStep(tank, 500)
    for (let i = 0; i < 30; i++) {
      tank.temp = boilC + 2
      exchangePhases(tank, 1, report.capacity)
      const evaporated = 1000 / vaporization
      expect(tank.fluids[liquid]).toBeCloseTo(2 - evaporated, 9)
      expect(tank.fluids[gas]).toBeCloseTo(evaporated * slPerL, 9)
      expect(report.phase).toBeCloseTo(-2, 9)
      expect(tank.temp).toBeCloseTo(boilC, 9)
      tank.temp = boilC - 10
      exchangePhases(tank, 1, report.capacity)
      expect(report.phase).toBeCloseTo(2, 9)
      expect(tank.fluids[gas]).toBeUndefined()
      expect(tank.fluids[liquid]).toBeCloseTo(2, 9)
    }
  },
)

test.each(['water', 'molten_lead', 'molten_copper', 'h2so4'])(
  '%s 凝固层留在罐内占容，重新供热后熔化',
  (key) => {
    const tank = createBuilding('tank', 0)
    tank._capL = 1
    tank.fluids = { [key]: 1 }
    const { meltC } = getFluidPhasePoints(key)
    tank.temp = meltC - 1
    const report = beginThermalStep(tank, reactorCapacity(tank, 0))
    exchangePhases(tank, 1, report.capacity)
    expect(report.phase).toBeCloseTo(1)
    const frozen = tank.frozen?.[key] ?? 0
    expect(frozen).toBeGreaterThan(0)
    expect(frozen).toBeLessThan(1)
    expect(getLiquidTotal(tank.fluids) + frozen).toBeCloseTo(1)
    expect(reactorCapacity(tank, 0)).toBeCloseTo(report.capacity)
    expect(mixFluidMapInto(tank, { water: 1 }, 1, 25)).toBeCloseTo(0)
    tank.temp = meltC + 1
    exchangePhases(tank, 1, report.capacity)
    expect(tank.frozen).toBeUndefined()
    expect(tank.fluids[key]).toBeCloseTo(1)
    expect(report.phase).toBeCloseTo(-1)
  },
)

test('旧储罐冷却混合气并从顶口排余气、底口取冷凝液，白名单可指定单一组分', () => {
  const game = world()
  const tank = createLegacyBuilding('tank', 0)
  tank.fluids = { o2: 4000, steam: 800 }
  tank.temp = 25
  tank.topPortMask = 1
  setBuildingAt(game, 3, 3, tank)
  const top = createBuilding('pipe', 0)
  const bottom = createBuilding('pipe', 2)
  setBuildingAt(game, 3, 2, top)
  setBuildingAt(game, 3, 4, bottom)
  updatePressure(game, 0.4)
  expect(tank.fluids.o2).toBe(4000)
  expect(tank.fluids.steam).toBeGreaterThan(0)
  expect(tank.fluids.water).toBeGreaterThan(0)
  expect(tank.thermal?.phase).toBeGreaterThan(0)
  expect(getTankVerticalLayers(tank).at(-1)?.id).toBe('water')
  transferFluids(game, 0.05)
  expect(getGasTotal(top.fluids)).toBeGreaterThan(0)
  expect(getLiquidTotal(top.fluids)).toBe(0)
  expect(getGasTotal(bottom.fluids)).toBe(0)
  expect(bottom.fluids.water).toBeGreaterThan(0)
  setPortFilterList(tank, 1, ['o2'])
  expect(filterTankPortFluidMap(game, 3, 3, tank, tank, 1, tank.fluids)).toEqual({ o2: tank.fluids.o2 })
  const before = tank.fluids.water
  stepVent(game, 4, 3, createBuilding('vent', 0), 0.1)
  expect(tank.fluids.water).toBe(before)
  expect((tank.fluids.o2 ?? 0) + (top.fluids.o2 ?? 0)).toBeLessThan(4000)
})

test('同一总压下仅高分压组分液化，高于临界温度或空间不足时不冷凝', () => {
  const tank = createBuilding('hp_tank', 0)
  tank.temp = 20
  tank.fluids = { co2: 150000, o2: 500 }
  exchangePhases(tank, 0.2, 1000)
  expect(tank.fluids.liquid_co2).toBeGreaterThan(0)
  expect(tank.fluids.o2).toBe(500)
  tank.fluids = { co2: 500, o2: 150000 }
  exchangePhases(tank, 0.2, 1000)
  expect(tank.fluids).toEqual({ co2: 500, o2: 150000 })
  tank.temp = 32
  tank.fluids = { co2: 160000 }
  exchangePhases(tank, 0.2, 1000)
  expect(tank.fluids).toEqual({ co2: 160000 })
  tank.temp = 20
  tank.frozen = { molten_iron: 2000 }
  tank.fluids = { steam: 100 }
  exchangePhases(tank, 0.2, 1000)
  expect(tank.fluids).toEqual({ steam: 100 })
})

test('混气管保持单相输送，疏水阀回收滞留的甲醇，不带走载气', () => {
  const game = world()
  const pipe = createBuilding('pipe', 0)
  pipe.temp = 20
  pipe.fluids = { o2: 0.25, ch3oh_vapor: 200 }
  setBuildingAt(game, 2, 2, pipe)
  const out = createBuilding('tank', 1)
  setBuildingAt(game, 4, 2, out)
  updatePressure(game, 0.2)
  const volume = pipe.held?.ch3oh
  expect(volume).toBeGreaterThan(0)
  expect(getLiquidTotal(pipe.fluids)).toBe(0)
  const gases = { ...pipe.fluids }
  stepTrap(game, 3, 2, createBuilding('steam_trap', 1), 0.2)
  expect(out.fluids).toEqual({ ch3oh: volume })
  expect(pipe.fluids).toEqual(gases)
  expect(pipe.fluids.o2).toBe(0.25)
  expect(getLiquidTotal(pipe.held ?? {})).toBe(0)
})

test('管路内密闭汽化到压力平衡，不反复振荡', () => {
  const pipe = createBuilding('pipe', 0)
  pipe.fluids = { water: 1 }
  pipe.temp = 160
  exchangePhases(pipe, 0.2, 960)
  expect(pipe.held?.steam).toBeGreaterThan(0)
  const initial = pipe.temp
  for (let i = 0; i < 100; i++) exchangePhases(pipe, 0.2, 960)
  expect(pipe.temp).toBeCloseTo(initial, 6)
  expect((pipe.fluids.water ?? 0) + (pipe.held?.steam ?? 0) / 1358.7).toBeCloseTo(1, 9)
})

test('JSON 与 PF 保留全部相态、微量液体、管道滞留和扩展流体编号', async () => {
  let text = ''
  const game = createGame({
    storage: {
      setItem: (_, v) => {
        text = v
      },
      getItem: () => text,
    },
  })
  game.world.grid = makeEmptyGrid()
  game.world.mapSeed = 'SIM-2'
  const tank = createBuilding('tank', 1)
  tank.fluids = Object.fromEntries(
    PHASE_PAIRS.flatMap(({ liquid, gas }) => [
      [liquid, 0.00025],
      [gas, 99.125],
    ]),
  )
  tank.frozen = { water: 0.00345, molten_copper: 1.2 }
  const pipe = createBuilding('pipe', 1)
  pipe.fluids = { o2: 5 }
  pipe.held = { ch3oh: 0.002 }
  setBuildingAt(game, 2, 2, tank)
  setBuildingAt(game, 3, 2, pipe)
  game.economy.deliveredFluids = { h2so4_vapor: 5 }
  const verify = () => {
    expect(getBuildingAt(game, 2, 2)).toMatchObject({ fluids: tank.fluids, frozen: tank.frozen })
    expect(getBuildingAt(game, 3, 2)).toMatchObject({ fluids: pipe.fluids, held: pipe.held })
    expect(game.economy.deliveredFluids).toEqual({ h2so4_vapor: 5 })
  }
  expect(saveGame(game)).toBe(true)
  expect(loadGame(game)).toBe(true)
  verify()
  await decodeAndApplySaveString(game, await encodeSaveString(game))
  verify()
})

test('复合铸件热量不足时保留整件，供热后按成分和熔化热结算', () => {
  const tank = createBuilding('tank', 0)
  tank.solids = [{ type: 'gear', temp: 25, mat: { form: 'gear', comp: { cu: 0.5, fe: 0.5 } } }]
  const report = beginThermalStep(tank, 100)
  tank.temp = 1350
  expect(tryRemeltComposedSolids(tank, tank.fluids, tank.temp, 1)).toBe(false)
  expect(tank.solids).toHaveLength(1)
  tank.temp = 2500
  expect(tryRemeltComposedSolids(tank, tank.fluids, tank.temp, 1)).toBe(true)
  expect(tank.fluids).toEqual({ molten_copper: 1, molten_iron: 1 })
  const heat = PHASE_RULES.filter((r) => r.id === 'fe' || r.id === 'cu').reduce((sum, r) => sum + r.fusion, 0)
  expect(report.phase * report.capacity).toBeCloseTo(-heat)
  expect(tank.solids).toHaveLength(0)
})

test('全冻结储罐存档读回后仍可吸热融化并从底口回收', async () => {
  const game = world()
  game.world.mapSeed = 'ice'
  const tank = createBuilding('tank', 0)
  tank.fluids = { water: 0.1 }
  tank.temp = -20
  setBuildingAt(game, 2, 2, tank)
  updatePressure(game, 0.5)
  expect(tank.frozen?.water).toBeCloseTo(0.1)
  expect(tank.fluids).toEqual({})
  await decodeAndApplySaveString(game, await encodeSaveString(game))
  const restored = getBuildingAt(game, 2, 2)
  if (restored?.type !== 'tank') throw new Error('储罐未恢复')
  const out = createBuilding('pipe', 2)
  setBuildingAt(game, 2, 3, out)
  restored.temp = 10
  updatePressure(game, 0.5)
  expect(restored.frozen).toBeUndefined()
  expect(restored.thermal?.phase).toBeLessThan(0)
  transferFluids(game, 0.05)
  expect(out.fluids.water).toBeGreaterThan(0)
  expect((restored.fluids.water ?? 0) + (out.fluids.water ?? 0)).toBeCloseTo(0.1)
})
