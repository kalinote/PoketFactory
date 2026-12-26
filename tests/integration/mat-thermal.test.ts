import './mat-fixtures'
import { drySite } from '../../scripts/metric-sites'
import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { P_ATM_BAR } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { PHASE_RULES, liquidRules } from '@/data/phase'
import { exchangePhases } from '@/simulation/fluid/phaseChange'
import { addMoles, molesPerUnit, spatialBalance } from '@/simulation/fluid/balance'
import { gasPressure } from '@/simulation/thermal/physics'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { airStock, readAir, setAirStock } from '@/simulation/environment/air'
import { injectLiquid, stepLiquids } from '@/simulation/space/liquid'
import { boilAt, phaseContact, condense } from '@/simulation/space/phase'
import { exchangeSolids } from '@/simulation/space/fusion'
import { stepSpatialHeat } from '@/simulation/space/thermal'
import { stepPorts } from '@/simulation/space/ports'
import { saturationBar } from '@/simulation/thermal/phase'
import { addAmounts } from '@/simulation/fluid/liquids'
import { shell, editSpace } from '@/world/space/edit'
import { liquidAt, gasVolume, UP, panelAt, buildingAt } from '@/world/space/geometry'
import { setBuildingAt } from '@/world/grid'
import { checkpoint } from './experiment'
import { at, lab, build, measureLab } from './z-helpers'

function gas(amountL: number, p: number, temp: number) {
  return (amountL * (p / P_ATM_BAR) * 298.15) / (temp + 273.15)
}

test.each(PHASE_RULES.flatMap((rule) => [true, false].map((metric) => ({ rule, name: rule.name, metric }))))(
  'A10 M4.1 $name 配对的纯相平衡、汽化、首滴冷凝与焓守恒 · 米制 $metric',
  ({ rule: r, metric }) => {
    const g = metric ? drySite() : lab()
    const volume = metric ? 2250 : 1000
    const id = at(),
      cold = at(2)
    build(g, [...shell(id, 1, 1, 1), ...shell(cold, 1, 1, 1)])
    const p = FLUIDS[r.gas].triplePBar ? 10 : P_ATM_BAR
    const t = boilAt(r, p)
    const amount = gas(900, p, t)
    expect(injectLiquid(g, id, { [r.liquid]: 100 }, t, 5)).toBe(100)
    setAirStock(g, id, { [r.gas]: gas(volume - 100, p, t) }, t)
    const tank = createBuilding('hp_tank', 0)
    tank._capL = 1000
    tank._maxBar = 100
    tank.temp = t
    tank.fluids = { [r.liquid]: 100, [r.gas]: amount }
    exchangePhases(tank, 1, 10000)
    phaseContact(g, id, 1)
    expect(tank.temp).toBeCloseTo(t, 6)
    expect(tank.fluids[r.liquid]).toBeCloseTo(100, 6)
    expect(liquidAt(g.world.space, id)).toBeCloseTo(100, 6)
    expect(saturationBar(r, t)).toBeCloseTo(p, 6)
    const l = g.world.space.liquids.get(id)!.layers[0]!
    const tankBar = gasPressure(tank.fluids[r.gas]!, 1000 - tank.fluids[r.liquid]!, tank.temp)
    const spaceBar = readAir(g, id).pressure
    expect(Math.abs(tankBar / spaceBar - 1)).toBeLessThan(0.01)
    expect(Math.abs((l.temp + 273.15) / (tank.temp + 273.15) - 1)).toBeLessThan(0.01)
    measureLab('M4.1-' + r.id, { t, tankBar, spaceBar })
    l.temp += 3
    const before = spatialBalance(g, [id])
    phaseContact(g, id, 0.01)
    expect(liquidAt(g.world.space, id)).toBeLessThan(100)
    expect(g.world.space.liquids.get(id)!.layers[0]!.temp).toBeLessThan(t + 3)
    const after = spatialBalance(g, [id])
    expect(after.moles[r.id]).toBeCloseTo(before.moles[r.id]!, 6)
    expect(Math.abs(after.heat - before.heat)).toBeLessThan(1e-5)
    const wall = panelAt(g.world.space, cold, UP)!
    const cap = 100000
    wall.temp = t - 10
    setAirStock(g, cold, { [r.gas]: gas(volume, p, t) }, t)
    const initial = spatialBalance(g, [cold])
    const n = condense(g, readAir(g, cold), wall, cap, wall.temp, 0.2, 1)
    expect(n).toBeGreaterThan(0)
    expect(wall.temp).toBeGreaterThan(t - 10)
    expect(g.world.space.liquids.get(cold)!.layers[0]!.fluids[r.liquid]).toBeCloseTo(n)
    const cooled = spatialBalance(g, [cold])
    expect(cooled.moles[r.id]).toBeCloseTo(initial.moles[r.id]!, 7)
    expect(cooled.heat + wall.temp * cap).toBeCloseTo(initial.heat + (t - 10) * cap, 4)
    // Remove the base and let the new droplet fall through a real shaft.
    build(g, [
      { action: 'dig', cell: at(2, 0, -1) },
      { action: 'remove', cell: cold, dir: 5 },
    ])
    stepLiquids(g, 1 / 30)
    expect(liquidAt(g.world.space, at(2, 0, -1))).toBeGreaterThan(0)
  },
)

test('M4.2 干空气允许 20 ℃ 蒸发；饱和时无净变化；低于三相点和超临界区保留库存', () => {
  const g = lab(),
    id = at(),
    s = g.world.space
  build(g, shell(id, 1, 1, 1))
  const r = liquidRules.get('water')!
  injectLiquid(g, id, { water: 10 }, 20, 4)
  setAirStock(g, id, { n2: 990 }, 20)
  phaseContact(g, id, 1)
  expect(s.liquids.get(id)!.layers[0]!.temp).toBeLessThan(20)
  expect(readAir(g, id).fractions.steam).toBeGreaterThan(0)
  const l = s.liquids.get(id)!.layers[0]!
  const volume = gasVolume(g.world, id)
  setAirStock(g, id, { n2: 950, steam: gas(volume, saturationBar(r, l.temp), l.temp) }, l.temp)
  const initial = l.liters
  for (let i = 0; i < 20; i++) phaseContact(g, id, 0.1)
  expect(liquidAt(s, id)).toBeCloseTo(initial, 9)
  expect(boilAt(r, 2)).toBeGreaterThan(boilAt(r, 1))
  for (const [p, t] of [
    [1, -25],
    [80, 40],
  ] as const) {
    const other = lab()
    build(other, shell(id, 1, 1, 1))
    injectLiquid(other, id, { liquid_co2: 10 }, t, 5)
    setAirStock(other, id, { co2: gas(990, p, t) }, t)
    phaseContact(other, id, 1)
    expect(liquidAt(other.world.space, id)).toBe(10)
    expect(other.world.space.phaseLimit.get(id)).toMatch(/三相点|超临界/)
  }
})

test.each([true, false])(
  'M4.3 甲醇摩尔分数 0.30 定压蒸馏，最初二十分之一 送入独立冷凝器，倒序 %s',
  (reverse) => {
    const g = lab(10),
      hot = at(),
      cold = at(2)
    build(g, [...shell(hot, 1, 1, 1), ...shell(cold, 1, 1, 1)])
    const l = { water: 7 / molesPerUnit('water'), ch3oh: 3 / molesPerUnit('ch3oh') }
    injectLiquid(g, hot, reverse ? { ch3oh: l.ch3oh, water: l.water } : l, 90, 2)
    setAirStock(g, cold, {}, 10)
    const wall = panelAt(g.world.space, cold, UP)!
    let delivered = 0
    const carrier: Record<string, number> = {}
    // Meter an inert sweep at atmospheric pressure. Heat is supplied by
    // a thermostat between strokes. Only the first half mole is collected.
    for (let i = 0; i < 2000 && delivered < 0.5 - 1e-9; i++) {
      g.world.space.liquids.get(hot)!.layers[0]!.temp = 90
      setAirStock(g, hot, { n2: gas(gasVolume(g.world, hot), P_ATM_BAR, 90) }, 90)
      phaseContact(g, hot, 1 / 30)
      const stock = airStock(readAir(g, hot))
      delete stock.n2
      const quantity = getFluidTotal(addMoles({}, stock))
      expect(quantity).toBeGreaterThan(0)
      const portion = Math.min(1, (0.5 - delivered) / quantity)
      const receiver = airStock(readAir(g, cold))
      addAmounts(receiver, stock, portion)
      addAmounts(carrier, stock, 1 - portion)
      setAirStock(g, cold, receiver, 90)
      delivered += quantity * portion
      setAirStock(g, hot, {}, 90)
    }
    expect(delivered).toBeCloseTo(0.5, 7)
    for (let i = 0; i < 400; i++) {
      wall.temp = 2
      condense(g, readAir(g, cold), wall, 100000, 2, 1, 0.1)
    }
    const collected = addMoles({}, g.world.space.liquids.get(cold)!.layers[0]!.fluids)
    const residual = spatialBalance(g, [hot]).moles
    const total = spatialBalance(g, [hot, cold]).moles
    addMoles(total, carrier)
    const first = spatialBalance(g, [cold]).moles
    expect(getFluidTotal(first)).toBeCloseTo(0.5, 7)
    expect(first.ch3oh! / getFluidTotal(first)).toBeGreaterThan(0.3)
    measureLab('M4.3', {
      reverse: Number(reverse),
      cut: getFluidTotal(first),
      condensed: getFluidTotal(collected),
      fraction: collected.ch3oh! / getFluidTotal(collected),
      residual: residual.ch3oh! / getFluidTotal(residual),
    })
    expect(getFluidTotal(collected)).toBeGreaterThan(0.46)
    expect(collected.ch3oh! / getFluidTotal(collected)).toBeGreaterThan(0.3)
    expect(residual.ch3oh! / getFluidTotal(residual)).toBeLessThan(0.3)
    expect(total.h2o).toBeCloseTo(7, 7)
    expect(total.ch3oh).toBeCloseTo(3, 7)
  },
)

test('M4.4 600 秒有限热量，两种挥发组分共享热预算和气隙', () => {
  for (const rate of [30, 60]) {
    const g = lab()
    build(g, shell(at(), 1, 1, 1))
    injectLiquid(g, at(), { water: 12, ch3oh: 10 }, 96, 4)
    setAirStock(g, at(), { n2: 140 }, 25)
    const before = spatialBalance(g, [at()])
    for (let i = 0; i < rate * 600; i++) phaseContact(g, at(), 1 / rate)
    const after = spatialBalance(g, [at()])
    expect(after.moles.h2o).toBeCloseTo(before.moles.h2o!, 7)
    expect(after.moles.ch3oh).toBeCloseTo(before.moles.ch3oh!, 7)
    measureLab('M4.4', {
      rate,
      heat: after.heat / before.heat - 1,
      water: after.moles.h2o! / before.moles.h2o! - 1,
      alcohol: after.moles.ch3oh! / before.moles.ch3oh! - 1,
      pressure: readAir(g, at()).pressure,
    })
    expect(Math.abs(after.heat / before.heat - 1)).toBeLessThan(1e-6)
    expect(readAir(g, at()).fractions.steam).toBeGreaterThan(0)
    expect(readAir(g, at()).fractions.ch3oh_vapor).toBeGreaterThan(0)
  }
})

test('M5.1 冷模接收熔融铅，固液共存后完全凝固，热模保持液态', () => {
  for (const warm of [true, false]) {
    const g = lab(),
      s = g.world.space,
      high = at(0, 0, 1)
    build(g, shell(at(), 1, 1, 2))
    for (const p of s.panels.values()) p.temp = warm ? 370 : 25
    if (warm) for (const id of [at(), high]) setAirStock(g, id, { n2: gas(1000, 1, 370) }, 370)
    injectLiquid(g, high, { molten_lead: 2 }, 370, 4)
    for (let i = 0; i < 20; i++) stepLiquids(g, 1 / 30)
    expect(liquidAt(s, at())).toBeCloseTo(2, 6)
    let mixed = false
    for (let i = 0; i < 450; i++) {
      if (warm) for (const p of s.panels.values()) p.temp = 370
      stepSpatialHeat(g, 1 / 30)
      if (s.deposits.size && s.liquids.size) mixed = true
    }
    if (warm) {
      expect(s.deposits.size).toBe(0)
      expect(liquidAt(s, at())).toBeCloseTo(2, 5)
    } else {
      expect(mixed).toBe(true)
      expect(liquidAt(s, at())).toBe(0)
      expect(s.deposits.get(at())?.amounts.molten_lead).toBeCloseTo(2, 6)
    }
  }
})

test('M5.2 冻堵限制取样，穿过存读档后加热再开放，质量按物质的量核算', async () => {
  const g = lab(),
    s = g.world.space
  build(g, [
    ...shell(at(), 1, 1, 1),
    { action: 'panel', cell: at(), dir: 1, material: 'iron', fitting: 'outlet', height: 0.005 },
  ])
  const pipe = createBuilding('pipe', 1)
  setBuildingAt(g, 15, 20, pipe)
  injectLiquid(g, at(), { heavy: 40 }, -8, 4)
  const before = spatialBalance(g, [at()])
  exchangeSolids(g, at(), 1)
  const after = spatialBalance(g, [at()])
  expect(after.heat).toBeCloseTo(before.heat, 6)
  expect(s.deposits.get(at())!.liters).toBeGreaterThan(5)
  expect(s.liquids.size).toBe(1)
  stepPorts(g, 1)
  expect(pipe.volL).toBe(0)
  expect(panelAt(s, at(), 1)!.message).toContain('固体')
  for (const copy of await checkpoint(g)) {
    const state = copy.world.space
    const b = buildingAt(copy.world, at(1))!
    if (b.type !== 'pipe') throw Error()
    stepPorts(copy, 1)
    expect(b.volL).toBe(0)
    const d = state.deposits.get(at())!
    d.temp = 100
    const heat = spatialBalance(copy, [at()]).heat
    for (let i = 0; i < 10; i++) exchangeSolids(copy, at(), 0.1)
    expect(state.deposits.size).toBe(0)
    expect(spatialBalance(copy, [at()]).heat).toBeCloseTo(heat, 5)
    stepPorts(copy, 1)
    expect(b.fluids.heavy).toBeGreaterThan(0)
    const total = spatialBalance(copy, [at()]).moles
    addMoles(total, b.fluids)
    expect(total.heavy).toBeCloseTo(before.moles.heavy!, 6)
  }
})

test.each([false, true])(
  'A10 M5.3 固液物质没有气相也能在设备和空间换相，满格冻结膨胀受限且不能回填 · 米制 %s',
  (metric) => {
    const b = createBuilding('tank', 1)
    b.fluids = { heavy: 1 }
    b.temp = -1
    exchangePhases(b, 1, 100)
    expect(b.frozen?.heavy).toBeGreaterThan(0)
    b.temp = 5
    exchangePhases(b, 1, 100)
    expect(b.frozen).toBeUndefined()
    const g = metric ? drySite() : lab(),
      volume = metric ? 2250 : 1000,
      id = at(0, 0, -1),
      s = g.world.space
    build(g, [{ action: 'dig', cell: id }])
    expect(injectLiquid(g, id, { water: volume }, -10, 3)).toBe(volume)
    exchangeSolids(g, id, 1)
    expect(s.deposits.size).toBe(0)
    stepLiquids(g, 0.1)
    const initial = s.liquids.get(id)!.layers[0]!
    // A new side opening creates expansion room.
    expect(initial.liters).toBe(volume)
    const cell = at(1, 0, -1)
    build(g, [{ action: 'dig', cell }])
    stepLiquids(g, 0.1)
    expect(liquidAt(s, id)).toBeLessThan(volume)
    exchangeSolids(g, id, 1)
    expect(s.deposits.size).toBeGreaterThan(0)
    expect(gasVolume(g.world, id)).toBeGreaterThanOrEqual(0)
    expect(editSpace(g, [{ action: 'fill', cell: id }])).toMatchObject({ ok: false })
  },
)
test('M4.4 相同物性、相同分压的两种蒸气平分冷壁热容，顺序不决定冷凝量', () => {
  for (const reverse of [false, true]) {
    const g = lab(),
      id = at()
    build(g, shell(id, 1, 1, 1))
    const wall = panelAt(g.world.space, id, UP)!
    const gases = reverse ? { marker: 900, ch3oh_vapor: 900 } : { ch3oh_vapor: 900, marker: 900 }
    setAirStock(g, id, gases, 80)
    wall.temp = 15
    const cap = 200
    const before = spatialBalance(g, [id])
    const n = condense(g, readAir(g, id), wall, cap, wall.temp, 1, 1)
    expect(n).toBeGreaterThan(0)
    expect(wall.temp).toBeGreaterThan(15)
    const stock = g.world.space.liquids.get(id)!.layers[0]!.fluids
    expect(stock.tracer).toBeCloseTo(n / 2, 9)
    expect(stock.ch3oh).toBeCloseTo(n / 2, 9)
    const after = spatialBalance(g, [id])
    expect(after.heat + wall.temp * cap).toBeCloseTo(before.heat + 15 * cap, 5)
    for (const key of ['tracer', 'ch3oh']) expect(after.moles[key]).toBeCloseTo(before.moles[key]!, 8)
    measureLab('M4.coCondense', { first: stock.ch3oh, second: stock.tracer, temp: wall.temp })
  }
})
