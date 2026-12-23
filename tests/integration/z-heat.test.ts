import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { condense, phaseContact } from '@/simulation/space/phase'
import { boilAt, waterRule } from './z-helpers'
import { saturationBar } from '@/simulation/thermal/phase'
import { P_ATM_BAR } from '@/data/balance'
function enthalpy(liters: number, temp: number, a: ReturnType<typeof readAir>) {
  return (
    liters * waterRule.liquidCp * (temp - 100) +
    a.capacity * (a.temp - 100) +
    ((a.fractions.steam ?? 0) * a.amountSL * waterRule.vaporization) / waterRule.slPerL
  )
}
import { stepSpatialHeat } from '@/simulation/space/thermal'
import { injectWater } from './z-helpers'
import { setBuildingAt } from '@/world/grid'
import { shell, type FaceEdit } from '@/world/space/edit'
import { atLevel } from '@/world/space/levels'
import { panelAt, UP, liquidAt } from '@/world/space/geometry'
import { measureLab, at, build, lab } from './z-helpers'

test('Z-3 热桥跨层传热，关闭后两端隔离，支撑板无旁通', () => {
  const g = lab()
  const bridge: FaceEdit = { action: 'panel', cell: at(), dir: UP, material: 'copper', fitting: 'heat' }
  build(g, [...shell(at(), 1, 1, 2), bridge])
  const a = createBuilding('heat_pipe', 1),
    b = createBuilding('heat_pipe', 1)
  if (a.type !== 'heat_pipe' || b.type !== 'heat_pipe') throw Error('导热管')
  a.temp = 240
  b.temp = 25
  setBuildingAt(g, 14, 20, a)
  setBuildingAt(atLevel(g, 1), 14, 20, b)
  for (let i = 0; i < 60; i++) stepSpatialHeat(g, 1 / 30)
  expect(a.temp).toBeLessThan(240)
  expect(b.temp).toBeGreaterThan(25)
  build(g, [{ ...bridge, opening: 0 }])
  const initial = b.temp
  for (let i = 0; i < 60; i++) stepSpatialHeat(g, 1 / 30)
  expect(b.temp).toEqual(initial)
})

test('Z-5C 密闭绝热水汽 600 秒与半步长，纯水沸点、潜热和水当量', () => {
  const { slPerL, vaporization } = waterRule
  const equilibria = []
  for (const rate of [30, 60]) {
    const g = lab(),
      s = g.world.space
    build(g, shell(at(), 1, 1, 1))
    setAirStock(g, at(), {}, 25)
    injectWater(g, at(), 25, 136, 10)
    const state = () => {
      const a = readAir(g, at()),
        water = s.liquids.get(at())!.layers[0]!
      return {
        heat: enthalpy(water.liters, water.temp, a),
        total: water.liters + (a.amountSL * (a.fractions.steam ?? 0)) / slPerL,
        temp: water.temp,
        vapor: a.amountSL,
        pressure: a.pressure,
      }
    }
    const before = state()
    for (let i = 0; i < 600 * rate; i++) phaseContact(g, at(), 1 / rate)
    const after = state()
    measureLab('Z5C', { ...after, rate, error: Math.abs(1 - after.heat / before.heat) })
    equilibria.push(after)
    expect(Math.abs(1 - after.heat / before.heat)).toBeLessThan(0.0001)
    expect(after.total).toBeCloseTo(25, 7)
    expect(after.vapor).toBeGreaterThan(100)
    expect(after.temp).toBeLessThan(before.temp)
    expect(after.temp).toBeCloseTo(boilAt(after.pressure), 2)
    expect(s.ledger.latent).toBeCloseTo((s.ledger.vaporized - s.ledger.condensed) * vaporization, 5)
    expect(s.ledger.latent).toBeGreaterThan(1000)
    for (let i = 0; i < rate * 15; i++) phaseContact(g, at(), 1 / rate)
    expect(state().temp).toBeCloseTo(after.temp, 5)
    expect(state().total).toBeCloseTo(after.total, 7)
  }
  expect(equilibria[0]!.pressure).toBeCloseTo(equilibria[1]!.pressure, 3)
  expect(boilAt(2)).toBeGreaterThan(boilAt(1) + 15)
})

test('Z-5C 冷壁按分压收集液滴、释放潜热，相同总压的干气无冷凝', () => {
  for (const steam of [0, 1, 1500]) {
    const g = lab(),
      s = g.world.space
    build(g, shell(at(), 1, 1, 1))
    setAirStock(g, at(), { steam, n2: 1600 - steam }, 120)
    const wall = panelAt(s, at(), UP)!
    const cap = 1000
    const energy = () =>
      enthalpy(liquidAt(s, at()), s.liquids.get(at())?.layers[0]?.temp ?? 0, readAir(g, at())) +
      cap * wall.temp
    const initial = energy()
    for (let i = 0; i < 600; i++) condense(g, readAir(g, at()), wall, cap, wall.temp, 0.06, 1 / 30)
    if (steam > 100) {
      expect(liquidAt(s, at())).toBeGreaterThan(0.1)
      expect(wall.temp).toBeGreaterThan(40)
      expect(readAir(g, at()).amountSL).toBeLessThan(1600)
      expect(liquidAt(s, at()) + (readAir(g, at()).amountSL - 100) / waterRule.slPerL).toBeCloseTo(
        1500 / waterRule.slPerL,
        8,
      )
    } else {
      expect(liquidAt(s, at())).toBe(0)
      expect(wall.temp).toBe(25)
    }
    expect(energy()).toBeCloseTo(initial, 5)
  }
})

test('Z-5C 饱和水汽平衡与无水的高温空气都不会无故产汽', () => {
  const g = lab()
  build(g, [...shell(at(), 1, 1, 1), ...shell(at(1), 1, 1, 1)])
  injectWater(g, at(), 100, 25, 5)
  const steam = (900 * saturationBar(waterRule, 25)) / P_ATM_BAR
  setAirStock(g, at(), { steam, n2: 900 - steam }, 25)
  setAirStock(g, at(1), { n2: 1000 }, 260)
  for (let i = 0; i < 600; i++) {
    phaseContact(g, at(), 1 / 30)
    phaseContact(g, at(1), 1 / 30)
  }
  expect(g.world.space.ledger.vaporized).toBe(0)
  expect(readAir(g, at(1)).fractions.steam).toBeUndefined()
})
