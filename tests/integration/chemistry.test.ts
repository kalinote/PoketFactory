import { transferFluids } from '@/simulation/fluid/flow'
import { stepCaster } from '@/simulation/production/caster'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { getChamberStats } from '@/buildings/chambers'
import { createGame } from '@/core/state'
import { EMERGENT_RULES } from '@/data/reactions'
import { contact, gasInventory, rankedBatches } from '@/simulation/chemistry/kinetics'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { exchangePhases, PHASE_RULES } from '@/simulation/fluid/phaseChange'
import { getGasTotal, getLiquidTotal, getTankVerticalLayers } from '@/simulation/fluid/properties'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import { stepTankReaction } from '@/simulation/fluid/tankReactions'
import { stepChamber } from '@/simulation/thermal/chamber'
import { reactCoalBed } from '@/simulation/thermal/chamber/coal'
import { beginThermalStep } from '@/simulation/thermal/process'
import { getBuildingAt, makeEmptyGrid, setBuildingAt } from '@/world/grid'
import { setupStarterFactory } from '@/world/starter'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { loadGame, saveGame } from '@/persistence/local'

function chamber() {
  const g = createGame()
  g.world.grid = makeEmptyGrid()
  initEnvTempGrid(g)
  const b = createBuilding('smelter', 0)
  b.chamberTemp = 900
  b.targetTempC = 0
  b.gasOutDir = 2
  b.gasOutMask = 4
  setBuildingAt(g, 8, 8, b)
  return { g, b, step: () => stepChamber(g, 8, 8, b, 1 / 30) }
}
test('铁矿还原按气体比例竞争，反转配置不改变路线，催化优先氢还原', () => {
  const reverse = [...EMERGENT_RULES].reverse()
  const run = (co: number, h2: number, catalyst = false) => {
    const { g, b, step } = chamber()
    b.solids = [{ type: 'iron_ore', temp: 800 }]
    b.gasesIn = { co, h2 }
    if (catalyst) {
      const ext = createBuilding('chamber_ext', 0)
      ext.modRole = 'catalyst'
      setBuildingAt(g, 9, 8, ext)
    }
    expect(rankedBatches(b, 1, reverse)).toEqual(rankedBatches(b))
    step()
    const t = createBuilding('tank', 0)
    t.temp = 900
    t.solids = [{ type: 'iron_ore', temp: 800 }]
    t.fluids = { co, h2 }
    stepTankReaction(t, 0.1, 1, true)
    if (!catalyst) expect(t.activeRuleId).toBe(b.activeRuleId)
    return b
  }
  expect(run(900, 450).activeRuleId).toBe('iron_smelting')
  expect(run(450, 900).activeRuleId).toBe('iron_h2_reduction')
  expect(run(550, 500).activeRuleId).toBe('iron_smelting')
  expect(run(550, 500, true).activeRuleId).toBe('iron_h2_reduction')
  const { g, b, step } = chamber()
  const ext = createBuilding('chamber_ext', 0)
  ext.modRole = 'catalyst'
  setBuildingAt(g, 9, 8, ext)
  b.solids = [{ type: 'iron_ingot', temp: 1500 }]
  b.chamberTemp = 1500
  step()
  expect(b.activeRuleId).toBeNull()
  expect(b.thermal?.threshold).toBe(1538)
})
test('连续煤床按氧煤比改变产物，出口白名单不选反应', () => {
  function run(rate: number, filter: string) {
    const { b, step } = chamber()
    b.gasFilter = filter
    b.portFilters = { 2: [filter] }
    b.solids = [{ type: 'coal', temp: 700 }]
    for (let i = 0; i < 60; i++) {
      b.chamberTemp = 700
      b.gasesIn.o2 = (b.gasesIn.o2 ?? 0) + rate / 30
      step()
    }
    const co = (b.gasOutBuf.co ?? 0) + (b.gasesIn.co ?? 0),
      co2 = (b.gasOutBuf.co2 ?? 0) + (b.gasesIn.co2 ?? 0)
    expect((co + co2) / 1020 + (b.gasifyCoalRem ?? 0) + b.solids.length).toBeCloseTo(1, 7)
    expect(co / 2 + co2 + (b.gasesIn.o2 ?? 0) + (b.gasOutBuf.o2 ?? 0)).toBeCloseTo(rate * 2, 6)
    return co / (co + co2)
  }
  const lean = run(100, 'co2'),
    rich = run(900, 'co')
  expect(lean).toBeGreaterThan(0.8)
  expect(rich).toBeLessThan(0.5)
  expect(run(900, 'co2')).toBeCloseTo(rich, 8)
})
test('气化与燃烧按同一份气体与碳预算结算，停留时间和分压影响产量', () => {
  function run(reverse: boolean, flow: number, steam: number) {
    const { g, b } = chamber()
    b.gasifyCoalRem = 0.8
    b.gasesIn = { steam, o2: 80, co2: 200 }
    b.chamberPress = 4
    const report = beginThermalStep(b, 1000)
    const gas = gasInventory(b)
    const exposure = contact(b, gas, 1, flow)
    reactCoalBed(
      b,
      gas,
      0.8,
      exposure,
      0.1,
      getChamberStats(g, 8, 8),
      1000,
      reverse ? [...EMERGENT_RULES].reverse() : EMERGENT_RULES,
    )
    const out = gasInventory(b)
    expect((out.co ?? 0) + (out.co2 ?? 0) + 1020 * (b.gasifyCoalRem ?? 0)).toBeCloseTo(200 + 1020 * 0.8, 7)
    expect((out.steam ?? 0) + (out.h2 ?? 0)).toBeCloseTo(steam, 8)
    expect(Object.keys(report.kinetics?.shares ?? {})).toHaveLength(4)
    return b.gasOutBuf
  }
  const normal = run(false, 0, 400)
  expect(run(true, 0, 400)).toEqual(normal)
  expect(run(true, 6000, 400).h2).toBeLessThan(normal.h2!)
  expect(run(false, 0, 20).h2).toBeLessThan(normal.h2!)
})
test('水煤气变换随温度反向，在平衡区停下，正逆反应热相抵', () => {
  const b = createBuilding('tank', 0)
  b.fluids = { steam: 430, co: 430 }
  const step = (temp: number) => {
    b.temp = temp
    beginThermalStep(b, 1200)
    stepTankReaction(b, 2, 1, true)
    return b.temp - temp
  }
  const heat = step(500)
  expect(heat).toBeGreaterThan(0)
  expect(b.fluids).toEqual({ co2: 430, h2: 430 })
  expect(step(720)).toBe(0)
  expect(step(920)).toBeCloseTo(-heat)
  expect(b.fluids).toEqual({ co: 430, steam: 430 })
  expect(step(920)).toBe(0)
})
test('冷水吸收 CO₂，升温或泄压解吸，溶液可搬运且不损失水或气体', () => {
  const b = createBuilding('tank', 0)
  b.fluids = { water: 500, co2: 1000 }
  b.temp = 12
  const report = beginThermalStep(b, 2000)
  exchangePhases(b, 1, 2000)
  const amount = b.fluids.carbonated_water ?? 0
  expect(amount).toBeGreaterThan(0)
  expect(report.phase).toBeGreaterThan(0)
  expect(getLiquidTotal(b.fluids)).toBeCloseTo(500)
  expect(getTankVerticalLayers(b).at(-1)?.isMix).toBe(true)
  expect(getGasTotal(b.fluids) + 4 * amount).toBeCloseTo(1000)
  const dest = createBuilding('tank', 0)
  expect(mixFluidMapInto(dest, { carbonated_water: amount }, amount, 95)).toBeCloseTo(amount)
  dest.ventOpen = true
  exchangePhases(dest, 1, 2000)
  expect(dest.temp).toBeLessThan(95)
  expect(dest.fluids.co2).toBeGreaterThan(0)
  expect(getLiquidTotal(dest.fluids)).toBeCloseTo(amount)
  expect(getGasTotal(dest.fluids) + 4 * (dest.fluids.carbonated_water ?? 0)).toBeCloseTo(4 * amount)
})
test('水与甲醇混液蒸馏、分级冷凝和回流，气液组成及潜热随工况改变', () => {
  const ratio = PHASE_RULES.find((r) => r.id === 'ch3oh')!.slPerL
  function flash(temp: number, area: number, reflux = 0) {
    const b = createBuilding('tank', 0)
    b.fluids = { water: 1, ch3oh: 1 + reflux }
    b.temp = temp
    beginThermalStep(b, 2000)
    exchangePhases(b, 0.02, 2000, area)
    expect((b.fluids.water ?? 0) + (b.fluids.steam ?? 0) / 1358.7).toBeCloseTo(1, 8)
    expect((b.fluids.ch3oh ?? 0) + (b.fluids.ch3oh_vapor ?? 0) / ratio).toBeCloseTo(1 + reflux, 8)
    return b
  }
  const hot = flash(92, 1)
  const purity = hot.thermal?.separation?.methanolFraction ?? 0
  expect(hot.temp).toBeLessThan(92)
  expect(purity).toBeGreaterThan(ratio / (ratio + 1358.7))
  expect(flash(92, 2).fluids.ch3oh_vapor).toBeGreaterThan(hot.fluids.ch3oh_vapor!)
  expect(flash(92, 1, 0.5).thermal?.separation?.methanolFraction).toBeGreaterThan(purity)
  expect(getGasTotal(flash(50, 1).fluids)).toBe(0)
  const cool = createBuilding('tank', 0)
  cool.temp = 81
  cool.fluids = { steam: 500, ch3oh_vapor: 500 }
  beginThermalStep(cool, 2000)
  exchangePhases(cool, 0.3, 2000)
  expect(cool.temp).toBeGreaterThan(81)
  expect(cool.thermal?.separation?.methanolFraction).toBeGreaterThan(0.5)
  expect((cool.fluids.water ?? 0) * 1358.7 + (cool.fluids.steam ?? 0)).toBeCloseTo(500)
})
test('本地和 PF 存档保留反应中的余煤、溶液和正向变换进度', async () => {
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
  const b = createBuilding('smelter', 0)
  b.gasifyCoalRem = 0.512345
  b.activeRuleId = 'water_gas_shift'
  b.progress = 0.3
  const t = createBuilding('tank', 0)
  t.fluids = { carbonated_water: 40.125 }
  setBuildingAt(game, 8, 8, b)
  setBuildingAt(game, 21, 26, t)
  saveGame(game)
  const restored = createGame()
  await decodeAndApplySaveString(restored, await encodeSaveString(game))
  expect(loadGame(game)).toBeTruthy()
  for (const g of [game, restored]) {
    expect(getBuildingAt(g, 8, 8)).toMatchObject({
      gasifyCoalRem: 0.512345,
      activeRuleId: 'water_gas_shift',
      progress: 0.3,
    })
    expect(getBuildingAt(g, 21, 26)).toMatchObject({ fluids: { carbonated_water: 40.125 } })
  }
})

test('高液位密闭蒸馏接近平衡后，罐温不在冷凝和汽化之间振荡', () => {
  const b = createBuilding('tank', 0)
  b.fluids = { water: 1000, ch3oh: 900 }
  b.temp = 111
  const temps = []
  for (let i = 0; i < 240; i++) {
    exchangePhases(b, 1 / 30, 2100)
    if (i >= 210) temps.push(b.temp)
  }
  expect(Math.max(...temps) - Math.min(...temps)).toBeLessThan(0.02)
})
test('从顶口取混合蒸气，冷凝后能经底口回流，改变下一轮甲醇浓度', () => {
  const { g } = chamber()
  const boiler = createBuilding('tank', 0)
  const condenser = createBuilding('tank', 0)
  boiler.fluids = { water: 1, ch3oh: 1 }
  boiler.temp = 91
  boiler.gasPress = 1
  boiler.topPortMask = 2
  condenser.topPortMask = 8
  setBuildingAt(g, 1, 2, boiler)
  setBuildingAt(g, 2, 2, condenser)
  exchangePhases(boiler, 1, 2000)
  const initial = getGasTotal(boiler.fluids)
  const fraction = (boiler.fluids.ch3oh_vapor ?? 0) / initial
  transferFluids(g, 1 / 30)
  expect(getGasTotal(condenser.fluids)).toBeGreaterThan(0)
  expect((condenser.fluids.ch3oh_vapor ?? 0) / getGasTotal(condenser.fluids)).toBeCloseTo(fraction)
  condenser.temp = 20
  exchangePhases(condenser, 1, 2000)
  expect(getGasTotal(condenser.fluids)).toBeCloseTo(0)
  const liquid = getLiquidTotal(condenser.fluids)
  expect(liquid).toBeGreaterThan(0.01)
  const before = (boiler.fluids.ch3oh ?? 0) / getLiquidTotal(boiler.fluids)
  boiler.gasPress = 0
  condenser.topPortMask = 0
  transferFluids(g, 1 / 30)
  expect(getLiquidTotal(condenser.fluids)).toBeLessThan(liquid)
  expect((boiler.fluids.ch3oh ?? 0) / getLiquidTotal(boiler.fluids)).toBeGreaterThan(before)
})
test('溶液需先解吸，铸造机不能把含气溶液当作纯材料', () => {
  const { g } = chamber()
  const caster = createBuilding('caster', 1)
  const src = createBuilding('pipe', 1)
  src.fluids = { carbonated_water: 3 }
  setBuildingAt(g, 3, 3, caster)
  setBuildingAt(g, 2, 3, src)
  stepCaster(g, 3, 3, caster, 0.5)
  expect(src.fluids.carbonated_water).toBe(3)
  expect(pushFluidToTarget(g, 3, 3, 1, src.fluids, 1, 20)).toBe(0)
})
