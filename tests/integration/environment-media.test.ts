import { expect, test } from 'vitest'
import { createBuilding, createLegacyBuilding } from '@/buildings/factory'
import { setPortFilterList } from '@/buildings/ports'
import { createGame } from '@/core/state'
import { initEnvTempGrid, stepEnvironmentTemperature } from '@/simulation/environment/temperature'
import { emitGas, returnWater, sampleMedium, stepMedia } from '@/simulation/environment/media'
import { updateIntakes } from '@/simulation/environment/intake'
import { pumpWater } from '@/simulation/fluid/pump'
import { exchangeAir } from '@/simulation/thermal/exchanger'
import { stepSeparator } from '@/simulation/fluid/separator'
import { stepTrap } from '@/simulation/fluid/trap'
import { stepVent } from '@/simulation/fluid/vent'
import { getBuildingAt, makeEmptyGrid, setBuildingAt, parseKey } from '@/world/grid'
import { setupStarterFactory } from '@/world/starter'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { loadGame, saveGame } from '@/persistence/local'

function factory() {
  const g = createGame()
  g.world.grid = makeEmptyGrid()
  for (const x of [5, 6, 8]) g.world.obstacles[x + ',5'] = 'water'
  initEnvTempGrid(g)
  return g
}
const powered = { powered: true, powerRatio: 1 }
function fan(mode: string) {
  return Object.assign(createLegacyBuilding('intake', 1), powered, {
    actualRpm: 1200,
    targetRpm: 1200,
    blowMode: mode,
  })
}
test('排液口热排水使同格水泵升温，远端取水仍冷，停止回排后水温恢复', () => {
  const g = factory()
  const pipe = createBuilding('pipe', 1)
  pipe.temp = 85
  pipe.fluids = { water: 70 }
  const trap = createBuilding('steam_trap', 1)
  const pump = Object.assign(createBuilding('pump', 1), powered)
  const out = createBuilding('pipe', 1)
  setBuildingAt(g, 3, 5, pipe)
  setBuildingAt(g, 4, 5, trap)
  setBuildingAt(g, 5, 5, pump)
  setBuildingAt(g, 6, 5, out)
  stepTrap(g, 4, 5, trap, 0.1)
  expect(pipe.fluids.water).toBeCloseTo(45)
  const hot = sampleMedium(g, 5, 5, true).temp
  expect(hot).toBeGreaterThan(23)
  expect(sampleMedium(g, 8, 5, true).temp).toBe(20)
  pumpWater(g, 0.1)
  expect(out.temp).toBeCloseTo(hot + 0.25)
  expect(out.fluids.water).toBeCloseTo(20)
  expect(sampleMedium(g, 5, 5, true).temp).toBeLessThan(hot)
  stepEnvironmentTemperature(g, 0.2)
  expect(sampleMedium(g, 6, 5, true).temp).toBeGreaterThan(20)
})
test('水中混合物只在连通水域扩散，出口受阻时不取水，恢复后按比例供液', () => {
  const g = factory()
  expect(returnWater(g, 5, 5, { liquid_co2: 60 }, 60, 20)).toBe(0)
  expect(returnWater(g, 7, 5, { water: 60 }, 60, 20)).toBe(0)
  returnWater(g, 5, 5, { water: 100, ch3oh: 100 }, 200, 20)
  stepMedia(g, 0.2)
  expect(sampleMedium(g, 6, 5, true).fractions.ch3oh).toBeGreaterThan(0)
  expect(sampleMedium(g, 8, 5, true).fractions).toEqual({ water: 1 })
  const before = sampleMedium(g, 5, 5, true).fractions.ch3oh!
  const pump = Object.assign(createBuilding('pump', 1), powered)
  setBuildingAt(g, 5, 5, pump)
  pumpWater(g, 0.1)
  expect(pump.lastWaterLS).toBe(0)
  expect(sampleMedium(g, 5, 5, true).fractions.ch3oh).toBe(before)
  const out = createBuilding('pipe', 1)
  setBuildingAt(g, 6, 5, out)
  pumpWater(g, 0.1)
  expect(out.fluids.ch3oh).toBeCloseTo(20 * before)
  expect(sampleMedium(g, 5, 5, true).fractions.ch3oh).toBeLessThan(before)
})
test('排气口改变附近鼓风机的供氧和混合气成分，远端仍按旧额定流量供氧', () => {
  for (const mode of ['auto', 'mixed']) {
    const g = factory()
    const source = createBuilding('pipe', 1)
    source.temp = 100
    source.fluids = { co2: 1500 }
    const vent = createBuilding('vent', 0)
    setBuildingAt(g, 3, 2, source)
    setBuildingAt(g, 4, 2, vent)
    stepVent(g, 4, 2, vent, 1)
    expect(source.fluids.co2 ?? 0).toBe(0)
    stepMedia(g, 0.2)
    const air = sampleMedium(g, 5, 2)
    expect(air.fractions.co2).toBeGreaterThan(0.01)
    expect(air.temp).toBeGreaterThan(sampleMedium(g, 10, 2).temp)
    const near = createBuilding('pipe', 1)
    const far = createBuilding('pipe', 1)
    setBuildingAt(g, 5, 2, fan(mode))
    setBuildingAt(g, 6, 2, near)
    setBuildingAt(g, 10, 2, fan('auto'))
    setBuildingAt(g, 11, 2, far)
    updateIntakes(g, 0.1)
    expect(far.fluids).toEqual({ o2: 60 })
    expect(near.temp).toBeCloseTo(air.temp)
    if (mode === 'mixed') {
      expect(near.fluids.co2).toBeCloseTo(air.fractions.co2! * 60)
      expect(near.fluids.n2).toBeGreaterThan(40)
    } else {
      expect(near.fluids.o2).toBeCloseTo((air.fractions.o2! * 60) / 0.21)
      expect(near.fluids.o2).toBeLessThan(60)
      expect(near.fluids.co2).toBeUndefined()
    }
  }
})
test('混合进气被阻时不刷新空气，直连气分阀可分出氧和氮', () => {
  const g = factory()
  setBuildingAt(g, 5, 2, fan('mixed'))
  emitGas(g, 5, 2, { co2: 360 }, 360, 30)
  const before = sampleMedium(g, 5, 2).fractions
  updateIntakes(g, 0.1)
  expect(sampleMedium(g, 5, 2).fractions).toEqual(before)
  const sep = Object.assign(createBuilding('gas_sep', 1), powered, { outMask: 6 })
  setPortFilterList(sep, 1, ['o2'])
  const oxygen = createBuilding('pipe', 1),
    waste = createBuilding('pipe', 2)
  setBuildingAt(g, 6, 2, sep)
  setBuildingAt(g, 7, 2, oxygen)
  setBuildingAt(g, 6, 3, waste)
  updateIntakes(g, 0.1)
  stepSeparator(g, 6, 2, sep, 1)
  expect(oxygen.fluids.o2).toBeCloseTo(60 * before.o2!)
  expect(oxygen.fluids.n2).toBeUndefined()
  expect(waste.fluids.n2).toBeCloseTo(60 * before.n2!)
  expect(waste.fluids.co2).toBeCloseTo(60 * before.co2!)
})
test('环境风把废气吹向下风口，停排后空气恢复并清理稀疏记录', () => {
  const g = factory()
  setBuildingAt(g, 2, 2, fan('env'))
  updateIntakes(g, 0.1)
  emitGas(g, 3, 2, { co2: 600 }, 600, 120)
  stepMedia(g, 0.2)
  expect(sampleMedium(g, 4, 2).fractions.co2).toBeGreaterThan(sampleMedium(g, 2, 2).fractions.co2!)
  for (const p of g.world.media.values())
    expect(Object.values(p.fractions).reduce((a, b) => a + b, 0)).toBeCloseTo(1)
  stepMedia(g, 90)
  expect(g.world.media.size).toBe(0)
})
test('本地存档与 PF 码保留取排温度、成分和进气模式，拒绝无效比例', async () => {
  let raw = ''
  const g = createGame({
    storage: {
      getItem: () => raw,
      setItem: (_, s) => {
        raw = s
      },
    },
  })
  setupStarterFactory(g, 'F-2026')
  const [x, y] = parseKey(Object.keys(g.world.obstacles).find((k) => g.world.obstacles[k] === 'water')!)
  setBuildingAt(g, 8, 8, fan('mixed'))
  returnWater(g, x, y, { water: 90, ch3oh: 10 }, 100, 88)
  emitGas(g, 8, 8, { co2: 500 }, 500, 110)
  stepMedia(g, 0.1)
  const air = sampleMedium(g, 8, 8),
    water = sampleMedium(g, x, y, true)
  saveGame(g)
  const imported = createGame()
  await decodeAndApplySaveString(imported, await encodeSaveString(g))
  expect(loadGame(g)).toBeTruthy()
  for (const game of [g, imported]) {
    expect(getBuildingAt(game, 8, 8)).toMatchObject({ blowMode: 'mixed' })
    expect(sampleMedium(game, 8, 8).fractions.co2).toBeCloseTo(air.fractions.co2!, 5)
    expect(sampleMedium(game, 8, 8).temp).toBeCloseTo(air.temp, 1)
    expect(sampleMedium(game, x, y, true).fractions.ch3oh).toBeCloseTo(water.fractions.ch3oh!, 5)
    expect(sampleMedium(game, x, y, true).temp).toBeCloseTo(water.temp, 1)
    expect(game.world.mixingTime).toBeCloseTo(0.1)
  }
  const data = JSON.parse(raw)
  data.media[0].fractions = { water: 2 }
  raw = JSON.stringify(data)
  expect(loadGame(g)).toBeFalsy()
  expect(sampleMedium(g, 8, 8).fractions.co2).toBeCloseTo(air.fractions.co2!)
})

test('换热器从热尾气取热，同时冷却当地空气，不消耗组分', () => {
  const g = factory()
  const hx = createBuilding('heat_exchanger', 1)
  hx.temp = 25
  emitGas(g, 2, 2, { co2: 1200 }, 1200, 150)
  const air = sampleMedium(g, 2, 2)
  exchangeAir(g, 2, 2, hx, 0.2, 1)
  const cooled = sampleMedium(g, 2, 2)
  expect(hx.temp).toBeGreaterThan(25)
  expect(cooled.temp).toBeLessThan(air.temp)
  expect(cooled.temp).toBeGreaterThan(hx.temp)
  expect(cooled.fractions).toEqual(air.fractions)
})

test('温度场缓存随岸线原地变化和地形替换失效，热扩散与重新建图一致', () => {
  const current = factory()
  function compare() {
    const fresh = factory()
    fresh.world.obstacles = { ...current.world.obstacles }
    for (const g of [current, fresh]) {
      initEnvTempGrid(g)
      g.world.envTempGrid[5]![5] = 80
      stepEnvironmentTemperature(g, 0.2)
    }
    expect(current.world.envTempGrid).toEqual(fresh.world.envTempGrid)
  }
  compare()
  current.world.obstacles['5,5'] = 'rock'
  compare()
  delete current.world.obstacles['5,5']
  current.world.obstacles['4,5'] = 'water'
  compare()
  current.world.obstacles = {}
  compare()
})
