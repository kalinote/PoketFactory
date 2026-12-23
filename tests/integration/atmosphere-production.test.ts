import { test, expect } from 'vitest'
import { createGame } from '@/core/state'
import { createBuilding } from '@/buildings/factory'
import { setupStarterFactory } from '@/world/starter'
import { atmospherePreset } from '@/data/atmosphere'
import { makeEmptyGrid, setBuildingAt } from '@/world/grid'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { sampleAir } from '@/simulation/environment/air'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { stepSimulation } from '@/simulation/step'
import { getFluidTotal } from '@/simulation/fluid/properties'

function factory(wind?: 1 | 3) {
  const game = createGame()
  const map = atmospherePreset()
  if (wind) map.wind = { dir: wind, speed: 1 }
  setupStarterFactory(game, 'F-2026', map)
  game.world.grid = makeEmptyGrid()
  game.world.obstacles = {}
  initEnvTempGrid(game)
  function power(x: number, y: number) {
    setBuildingAt(game, x, y, createBuilding('terminal', 1))
    for (const dx of [-2, -1, 1, 2]) setBuildingAt(game, x + dx, y, createBuilding('solar', 1))
    recomputePowerGrid(game)
  }
  return { game, power }
}

function burn(mode: 'near' | 'upwind' | 'fan' | 'far' | 'stop') {
  const { game, power } = factory(mode === 'upwind' ? 3 : 1)
  const source = mode === 'far' ? 30 : 8
  const pipe = createBuilding('insulated_pipe', 1)
  setBuildingAt(game, source, 9, pipe)
  setBuildingAt(game, source, 10, createBuilding('vent', 1))
  const intake = createBuilding('intake', 1)
  intake.blowMode = 'mixed'
  intake.targetRpm = 1400
  setBuildingAt(game, 9, 10, intake)
  const furnace = createBuilding('furnace', 1)
  furnace.ducted = true
  furnace.chamberTemp = 550
  furnace.fuelBuf = [{ type: 'coal', temp: 25 }]
  setBuildingAt(game, 10, 10, furnace)
  if (mode === 'fan') {
    const fan = createBuilding('intake', 2)
    fan.blowMode = 'env'
    fan.targetRpm = 4800
    setBuildingAt(game, 9, 9, fan)
  }
  power(10, 12)
  const r = { o2: 0, co2: 0, oxygenSL: 0, coSL: 0, exhaustCO2: 0, heatingC: 0, finalC: 0 }
  for (let i = 0; i < 150; i++) {
    // Meter the same 1,500 SL/s external plume. All other transfers, heat
    // exchange, power and chemical reactions advance in the real game loop.
    if (mode !== 'stop' || i < 60) {
      pipe.fluids = { co2: 50 }
      pipe.temp = 25
    }
    stepSimulation(game, 1 / 30)
    const flue = furnace.thermal?.flue
    if (i === 44) r.heatingC = furnace.chamberTemp
    if (i >= 60) {
      const f = sampleAir(game, 9, 10).fractions
      r.o2 += (100 * (f.o2 ?? 0)) / 90
      r.co2 += (100 * (f.co2 ?? 0)) / 90
    }
    r.oxygenSL += (flue?.oxygenSLs ?? 0) / 30
    r.coSL += (flue?.products.co ?? 0) / 30
    r.exhaustCO2 += (flue?.products.co2 ?? 0) / 30
  }
  r.finalC = furnace.chamberTemp
  return r
}

test('ENV-3 · 同一批燃料，反向风、横向送风、排口移远或停排可减轻回流并恢复供氧', () => {
  const near = burn('near')
  const readings = [{ mode: 'near', ...near }]
  for (const mode of ['upwind', 'fan', 'far', 'stop'] as const) {
    const other = burn(mode)
    readings.push({ mode, ...other })
    expect(other.o2, mode).toBeGreaterThan(near.o2)
    expect(other.co2, mode).toBeLessThan(near.co2)
    expect(other.oxygenSL, mode).toBeGreaterThan(near.oxygenSL)
    expect(other.coSL, mode).toBeLessThan(near.coSL)
    if (mode === 'far') expect(other.heatingC).toBeGreaterThan(near.heatingC)
    expect(other.finalC).toBeGreaterThan(near.heatingC)
  }
  if (process.env.PF_AIR_REPORT) console.table(readings)
})

test('ENV-3 · 混合进气连续炼铜，尾气堵塞后积压停产，恢复排气后重启', () => {
  const { game, power } = factory()
  const intake = createBuilding('intake', 1)
  intake.blowMode = 'mixed'
  intake.targetRpm = 1500
  setBuildingAt(game, 6, 7, intake)
  const smelter = createBuilding('smelter', 1)
  Object.assign(smelter, {
    solidOutMask: 6,
    gasOutDir: 0,
    gasOutMask: 1,
    chamberTemp: 800,
    portFilters: { 1: ['copper_ingot'], 2: ['feo'] },
  })
  setBuildingAt(game, 7, 7, smelter)
  const copper = createBuilding('storage', 1)
  copper.outPaused = true
  setBuildingAt(game, 8, 7, copper)
  setBuildingAt(game, 7, 8, Object.assign(createBuilding('storage', 1), { outPaused: true }))
  const vent = createBuilding('vent', 1)
  setBuildingAt(game, 7, 6, vent)
  power(7, 9)
  function run(seconds: number) {
    for (let i = 0; i < seconds * 30; i++) {
      if (smelter.solids.length < 4) smelter.solids.push({ type: 'copper_ore', temp: 25 })
      stepSimulation(game, 1 / 30)
    }
    return copper.items.length
  }
  expect(run(10)).toBeGreaterThanOrEqual(3)
  expect(sampleAir(game, 7, 6).fractions.so2).toBeGreaterThan(0)
  expect(smelter.gasOutBuf.n2).toBeGreaterThan(0)
  setBuildingAt(game, 7, 6, null)
  const blocked = run(30)
  expect(smelter.gasOutBuf.n2).toBeGreaterThan(9000)
  expect(intake.lastFlowSLs).toBe(0)
  expect(run(5)).toBe(blocked)
  setBuildingAt(game, 7, 6, vent)
  expect(run(25)).toBeGreaterThan(blocked + 3)
  expect(getFluidTotal(smelter.gasOutBuf)).toBeLessThan(100)
  expect(copper.items.every((i) => i.type === 'copper_ingot')).toBe(true)
})
