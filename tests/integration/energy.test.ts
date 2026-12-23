import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import { createBuilding, createLegacyBuilding } from '@/buildings/factory'
import { getBuildingAt, setBuildingAt, makeEmptyGrid } from '@/world/grid'
import { setupStarterFactory } from '@/world/starter'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { sampleMedium, stepMedia } from '@/simulation/environment/media'
import { unloadPlate } from '@/simulation/electricity/electrodes'
import { stepCell } from '@/simulation/electricity/cell'
import { stepCoal } from '@/simulation/electricity/coal'
import { stepRegulator } from '@/simulation/electricity/regulator'
import { updateTankPressure } from '@/simulation/fluid/tank'
import { stepCompressor } from '@/simulation/fluid/compressor'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { stepElectrolyzer } from '@/simulation/production/electrolyzer'
import { getGasCapSL } from '@/simulation/fluid/properties'
import { stepSimulation } from '@/simulation/step'
import { stepChamber } from '@/simulation/thermal/chamber'
import { solveConduction } from '@/simulation/thermal/conduction'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { loadGame, saveGame } from '@/persistence/local'

function setup() {
  const g = createGame()
  g.world.grid = makeEmptyGrid()
  initEnvTempGrid(g)
  const cell = createLegacyBuilding('cell', 1)
  setBuildingAt(g, 8, 8, cell)
  return { g, cell, tick: (dt = 1) => stepCell(g, 8, 8, cell, dt) }
}

test('同一槽换铜或碳正极，保留槽液和铁损耗，副产氢气与硫酸亚铁可独立回收', () => {
  const { g, cell, tick } = setup()
  expect(tryInsertItem(g, 8, 8, 'iron_ingot', 1)).toBe(true)
  expect(tryInsertItem(g, 8, 8, 'copper_ingot', 1)).toBe(true)
  cell.splitProducts = true
  cell.electrolyte = { h2so4: 5 }
  const gas = createBuilding('pipe', 1),
    liquid = createBuilding('pipe', 2)
  setBuildingAt(g, 9, 8, gas)
  setBuildingAt(g, 8, 9, liquid)
  tick()
  expect(cell.genKW).toBeCloseTo(95)
  expect(cell.energy?.heatKW).toBeGreaterThan(0)
  expect(cell.ironConsFrac).toBeCloseTo(1 / 14)
  const box = createBuilding('storage', 3)
  setBuildingAt(g, 7, 8, box)
  expect(unloadPlate(g, 8, 8, cell, 'anode')).toContain('未完成')
  expect(unloadPlate(g, 8, 8, cell, 'cathode')).toContain('已退回')
  expect(box.items).toMatchObject([{ type: 'copper_ingot' }])
  expect(cell.electrolyte.h2so4).toBeCloseTo(4.82)
  expect(tryInsertItem(g, 8, 8, 'coal', 1)).toBe(true)
  tick()
  expect(cell.activeSystemId).toBe('fe_c_voltaic')
  expect(cell.genKW).toBeCloseTo(70)
  expect(cell.ironConsFrac).toBeCloseTo(1 / 14 + 1 / 18)
  expect(gas.fluids.h2).toBeCloseTo(180)
  expect(liquid.fluids.feso4).toBeCloseTo(0.18)
})
test('氢氧按介质调整功率，接近满槽按余量反应，完全堵塞时停机', () => {
  for (const [medium, kw] of [
    ['h2so4', 160],
    ['water', 105],
  ] as const) {
    const { cell, tick } = setup()
    cell.cathode = [{ type: 'coal', temp: 25 }]
    cell.gasIn = { h2: 520, o2: 260 }
    cell.electrolyte = { [medium]: 1 }
    cell.liqOutBuf = { water: 12 - 130 / 1358.7 }
    tick()
    expect(cell.genKW).toBeCloseTo(kw / 2)
    expect(cell.gasIn.h2).toBeCloseTo(390)
    expect(cell.gasIn.o2).toBeCloseTo(195)
    expect(cell.liqOutBuf.water).toBeCloseTo(12)
    tick()
    expect(cell.genKW).toBe(0)
    expect(cell.energy?.heatKW).toBe(0)
    expect(cell.gasIn.h2).toBeCloseTo(390)
  }
})
test('甲醇电池的 CO₂ 排入当地空气，夹带热量可回收', () => {
  const { g, cell, tick } = setup()
  cell.anode = [{ type: 'coal', temp: 25 }]
  cell.electrolyte = { ch3oh: 1, h2so4: 1 }
  cell.gasIn = { o2: 180 }
  tick()
  expect(cell.genKW).toBe(185)
  expect(cell.gasOutBuf.co2).toBe(120)
  expect(cell.liqOutBuf.water).toBeCloseTo(0.1958)
  expect(cell.temp).toBeGreaterThan(25)
  tick()
  expect(sampleMedium(g, 9, 8).fractions.co2).toBeGreaterThan(0)
  expect(cell.genKW).toBe(0)
})
test('铅酸半放电可反向充满，缺电不能凭空充电，完整循环复原极板和介质', () => {
  const { g, cell, tick } = setup()
  cell.anode = [{ type: 'lead_ingot', temp: 25 }]
  cell.cathode = [{ type: 'pbo2', temp: 25 }]
  cell.electrolyte = { h2so4: 1.2 }
  cell.cellMode = 'discharge'
  tick(9)
  expect(cell.socPct).toBe(50)
  cell.cellMode = 'charge'
  tick()
  expect(cell.chargeKW).toBe(0)
  expect(cell.socPct).toBe(50)
  setBuildingAt(g, 7, 8, createBuilding('terminal', 1))
  for (let i = 6; i <= 10; i++) setBuildingAt(g, i, 7, createBuilding('solar', 0))
  recomputePowerGrid(g)
  tick(10.5)
  expect(cell.chargeKW).toBeCloseTo(120)
  expect(cell.socPct).toBe(100)
  expect(cell.pbRxnProg).toBe(0)
  cell.cellMode = 'discharge'
  tick(22)
  expect(cell.genKW).toBeCloseTo((140 * 18) / 22)
  expect(cell.socPct).toBe(0)
  expect(cell.anode[0]?.type).toBe('pbso4')
  expect(cell.cathode[0]?.type).toBe('pbso4')
  cell.cellMode = 'charge'
  tick(21)
  expect(cell.anode[0]?.type).toBe('lead_ingot')
  expect(cell.cathode[0]?.type).toBe('pbo2')
  expect(cell.electrolyte.h2so4).toBeCloseTo(1.2)
})
test('电解槽只接受部分气体时保留差额，堵塞降到零耗电，恢复后严格 2:1', () => {
  const { g } = setup()
  const el = Object.assign(createBuilding('electrolyzer', 1), { powered: true, powerRatio: 1, waterInL: 1 })
  const h = createBuilding('pipe', 1),
    o = createBuilding('pipe', 2)
  const start = getGasCapSL('pipe') - 1
  h.fluids = { h2: start }
  setBuildingAt(g, 6, 5, h)
  setBuildingAt(g, 5, 6, o)
  stepElectrolyzer(g, 5, 5, el, 0.1)
  expect(el.pendingGas?.h2).toBeCloseTo(0.05 * 1358.7 - 1)
  expect(el.energy).toMatchObject({ drawKW: 40, workKW: 32, heatKW: 8 })
  stepElectrolyzer(g, 5, 5, el, 0.1)
  expect(el.waterInL).toBeCloseTo(0.95)
  expect(el.energy?.requestKW).toBe(0)
  h.fluids = {}
  stepElectrolyzer(g, 5, 5, el, 0.1)
  expect(el.pendingGas).toBeUndefined()
  expect(1 + h.fluids.h2!).toBeCloseTo(2 * o.fluids.o2!)
  o.fluids = { o2: getGasCapSL('pipe') }
  const rem = el.waterInL
  stepElectrolyzer(g, 5, 5, el, 0.1)
  expect(el.stateTag).toContain('氧气出口')
  expect(el.waterInL).toBe(rem)
  expect(el.energy?.drawKW).toBe(0)
})
test('压缩后储气，断开电机再膨胀回电，热损耗与电功分别记录', () => {
  const { g } = setup()
  const comp = Object.assign(createBuilding('compressor', 1), { powered: true, powerRatio: 1 })
  const gas = createBuilding('pipe', 1),
    stored = createBuilding('hp_tank', 1)
  gas.fluids = { n2: 800 }
  setBuildingAt(g, 4, 4, gas)
  setBuildingAt(g, 6, 4, stored)
  stepCompressor(g, 5, 4, comp, 0.1)
  expect(comp.energy).toMatchObject({ drawKW: 30, workKW: 25.5, heatKW: 4.5 })
  expect(stored.fluids.n2).toBeCloseTo(52)
  for (let i = 1; i < 100; i++) {
    gas.fluids = { n2: 800 }
    stepCompressor(g, 5, 4, comp, 0.1)
    updateTankPressure(g, 6, 4, stored, 0.1)
  }
  expect(stored.pressure).toBeGreaterThan(1)
  comp.powered = false
  stepCompressor(g, 5, 4, comp, 0.1)
  expect(comp.energy?.drawKW).toBe(0)
  const reg = createLegacyBuilding('regulator', 1)
  const before = stored.fluids.n2!
  expect(before).toBeCloseTo(5200)
  const out = createBuilding('pipe', 1)
  setBuildingAt(g, 8, 4, out)
  stepRegulator(g, 7, 4, reg, 0.1)
  expect(reg.genKW).toBeGreaterThan(0)
  expect(reg.energy!.workKW).toBeCloseTo(reg.genKW + reg.energy!.heatKW)
  expect(out.fluids.n2! + (stored.fluids.n2 ?? 0)).toBeCloseTo(before)
})
test('煤电余热通过导热管维持无外部加热的蒸汽工序，切断导热后对照组不产汽', () => {
  const { g } = setup()
  const gen = createBuilding('coal_gen', 1),
    pipe = createBuilding('heat_pipe', 1)
  const boiler = Object.assign(createBuilding('smelter', 1), { waterInL: 3, targetTempC: 0 })
  const control = Object.assign(createBuilding('smelter', 1), { waterInL: 3, targetTempC: 0 })
  setBuildingAt(g, 4, 4, gen)
  setBuildingAt(g, 5, 4, pipe)
  setBuildingAt(g, 6, 4, boiler)
  setBuildingAt(g, 4, 6, control)
  for (let i = 0; i < 600; i++) {
    if (!gen.fuelQueue.length) gen.fuelQueue.push('coal')
    stepCoal(g, 4, 4, gen, 0.1)
    stepMedia(g, 0.1) // Keep the open firebox supplied during the 60s run.
    stepChamber(g, 6, 4, boiler, 0.1)
    stepChamber(g, 4, 6, control, 0.1)
    solveConduction(g, [{ x: 5, y: 4, b: pipe }], 0.1)
  }
  expect(gen.energy?.generationKW).toBeCloseTo(80)
  expect(gen.thermal?.outgoing).toBeGreaterThan(0)
  expect(control.waterInL).toBe(3)
  expect(boiler.waterInL).toBeLessThan(2.8)
  expect(sampleMedium(g, 4, 4).fractions.co2).toBeGreaterThan(0)
})
test('空转电解槽释放电网容量，进水后重新请求电力', () => {
  const { g } = setup()
  const el = createBuilding('electrolyzer', 1)
  setBuildingAt(g, 4, 5, el)
  setBuildingAt(g, 4, 4, createBuilding('terminal', 1))
  setBuildingAt(g, 5, 4, createBuilding('solar', 0))
  setBuildingAt(g, 5, 5, createBuilding('vent', 1))
  setBuildingAt(g, 4, 6, createBuilding('vent', 1))
  recomputePowerGrid(g)
  stepSimulation(g, 1 / 30)
  expect(g.world.powerState.totalDemand).toBe(0)
  el.waterInL = 1
  stepSimulation(g, 1 / 30)
  expect(g.world.powerState.totalDemand).toBe(40)
  stepSimulation(g, 1 / 30)
  expect(el.energy?.drawKW).toBe(25)
})
test('本地与 PF 保存煤电燃烧、分排口、反应进度、积压的产物和水', async () => {
  let raw = ''
  const game = createGame({
    storage: {
      getItem: () => raw,
      setItem: (_, s) => {
        raw = s
      },
    },
  })
  setupStarterFactory(game, 'F-2026')
  const cell = Object.assign(createBuilding('cell', 1), {
    splitProducts: true,
    gasOutBuf: { h2: 124.5 },
    liqOutBuf: { feso4: 0.04 },
    ironConsFrac: 0.625,
  })
  const coal = Object.assign(createBuilding('coal_gen', 0), {
    temp: 245,
    burnTimer: 2.5,
    burning: true,
    fuelQueue: ['coal'],
  })
  const el = Object.assign(createBuilding('electrolyzer', 1), { waterInL: 1.35, pendingGas: { h2: 15.2 } })
  setBuildingAt(game, 8, 8, cell)
  setBuildingAt(game, 25, 23, coal)
  setBuildingAt(game, 21, 26, el)
  saveGame(game)
  const restored = createGame()
  await decodeAndApplySaveString(restored, await encodeSaveString(game))
  expect(loadGame(game)).toBeTruthy()
  for (const g of [game, restored]) {
    expect(getBuildingAt(g, 8, 8)).toMatchObject({
      splitProducts: true,
      ironConsFrac: 0.625,
      gasOutBuf: { h2: 124.5 },
      liqOutBuf: { feso4: 0.04 },
    })
    expect(getBuildingAt(g, 25, 23)).toMatchObject({
      temp: 245,
      burnTimer: 2.5,
      burning: true,
      fuelQueue: ['coal'],
    })
    expect(getBuildingAt(g, 21, 26)).toMatchObject({ waterInL: 1.35, pendingGas: { h2: 15.2 } })
  }
})
test('同一份煤用于火炉直接加热或煤电联供，均产生烟气，只有发电机供电', () => {
  const { g } = setup()
  const furnace = createBuilding('furnace', 1)
  const gen = createBuilding('coal_gen', 1)
  gen.fuelQueue.push('coal')
  furnace.fuelBuf.push({ type: 'coal', temp: 25 })
  setBuildingAt(g, 3, 4, furnace)
  setBuildingAt(g, 9, 4, gen)
  stepChamber(g, 3, 4, furnace, 0.1)
  stepCoal(g, 9, 4, gen, 0.1)
  expect(furnace.thermal?.flue).toMatchObject({ collected: false, co2: 170 })
  expect(furnace.thermal?.heating).toBeGreaterThan(0)
  expect(gen.energy?.products.co2).toBeCloseTo(255)
  expect(g.world.powerState.totalSupply).toBeCloseTo(80)
})
test('两组新装入的铅酸电池共享余电，自动调峰时不超过余量', () => {
  const { g, cell } = setup()
  const second = createBuilding('cell', 1)
  setBuildingAt(g, 6, 8, second)
  setBuildingAt(g, 7, 8, createBuilding('terminal', 1))
  setBuildingAt(g, 7, 7, createBuilding('solar', 0))
  for (const battery of [cell, second]) {
    battery.anode = [{ type: 'pbso4', temp: 25 }]
    battery.cathode = [{ type: 'pbso4', temp: 25 }]
    battery.electrolyte = { water: 1 }
  }
  recomputePowerGrid(g)
  stepSimulation(g, 0.1)
  expect(cell.chargeKW + second.chargeKW).toBeCloseTo(22.5)
  expect(g.world.powerState.totalDemand).toBeCloseTo(22.5)
  expect(cell.pbChargeProg).toBeGreaterThan(0)
})
