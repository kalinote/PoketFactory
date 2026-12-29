import { expect, test } from 'vitest'
import { at, build, place } from '../../scripts/z-labs'
import { drySite, metricSite } from '../../scripts/metric-sites'
import { panel } from '../../scripts/column'
import { shell, editSpace } from '@/world/space/edit'
import { panelAt, DOWN } from '@/world/space/geometry'
import { isBelt } from '@/buildings/guards'
import { charge } from '@/data/bed'
import { addSolid } from '@/simulation/space/fusion'
import { addLiquid } from '@/simulation/space/matter'
import { reactCell, spatialRules, paths, recent, conversion } from '@/simulation/space/chemistry'
import { measureReactions, syncMeter } from '@/simulation/space/reactionMeter'
import { readAir, airStock, setAirStock, emitGas, withdrawAir } from '@/simulation/environment/air'
import { stepMedia } from '@/simulation/environment/media'
import { stepSimulation } from '@/simulation/step'
import { checkpoint } from './experiment'
import { EMERGENT_RULES } from '@/data/reactions'
import { spatialBalance } from '@/simulation/fluid/balance'
import { stepSpatialHeat } from '@/simulation/space/thermal'
const a = at(),
  b = at(1),
  c = charge('coal')!
const path = paths.find((p) => p.rule.id === 'water_gas_reaction')!
const shift = paths.find((p) => p.rule.id === 'water_gas_shift')!
function bed(g: ReturnType<typeof drySite>, id = a, n = 1) {
  addSolid(g.world.space, id, c.key, c.units * n, 1050)
}
const stock = (g: ReturnType<typeof drySite>, id = a) => airStock(readAir(g, id))
const remaining = (g: ReturnType<typeof drySite>, id = a) =>
  (g.world.space.deposits.get(id)?.amounts[c.key] ?? 0) / c.units

test('P5-A 同壳两仓切换供气，气体迁入与原位生成分别计量', () => {
  const g = drySite(),
    s = g.world.space
  build(g, [...shell(a, 2, 1, 1), panel(a, 1, 'valve', 0, 0.5)])
  for (const id of [a, b]) {
    bed(g, id)
    setAirStock(g, id, id === a ? { steam: 900 } : { n2: 900 }, 1050)
  }
  const m = measureReactions(g, b)
  stepMedia(g, 0.2)
  expect(remaining(g)).toBeLessThan(1)
  expect(remaining(g, b)).toBe(1)
  expect(stock(g, b).co).toBeUndefined()
  setAirStock(g, a, { co: 950, n2: 600 }, 1050)
  panelAt(s, a, 1)!.opening = 1
  stepMedia(g, 0.2)
  expect(stock(g, b).co).toBeGreaterThan(0)
  expect(m.net).toEqual({})
  panelAt(s, a, 1)!.opening = 0
  setAirStock(g, b, { steam: 900 }, 1050)
  const n = remaining(g)
  stepMedia(g, 0.2)
  expect(remaining(g)).toBe(n)
  expect(m.net[path.rule.id]).toBeGreaterThan(0)
  expect(conversion(m, path).left).toBeCloseTo(c.mol * remaining(g, b), 8)
})

test('P5-B 停料、热量耗尽与液封均停止，恢复后复产', () => {
  const g = drySite(),
    s = g.world.space
  build(g, shell(a, 1, 1, 1))
  bed(g, a, 0.02)
  setAirStock(g, a, { steam: 1800 }, 1100)
  for (let i = 0; i < 80; i++) reactCell(g, a, 0.2)
  expect(remaining(g)).toBeLessThan(1e-9)
  bed(g)
  setAirStock(g, a, { steam: 900 }, 800.1)
  s.deposits.get(a)!.temp = 800.1
  const rows = reactCell(g, a, 0.2)
  expect(readAir(g, a).temp).toBeGreaterThanOrEqual(800)
  expect(readAir(g, a).temp).toBeLessThan(800.001)
  expect(rows[0]!.heat).toBeLessThan(0)
  const prev = remaining(g)
  for (let i = 0; i < 100; i++) reactCell(g, a, 0.2, undefined, [path])
  expect(remaining(g)).toBeCloseTo(prev, 3)
  for (const p of s.panels.values()) p.temp = 1200
  for (let i = 0; i < 60; i++) stepSpatialHeat(g, 1 / 30)
  expect(reactCell(g, a, 0.2).find((r) => r.id === path.rule.id)!.rate).toBeGreaterThan(0)
  addLiquid(s, a, { water: 10 }, 25)
  const covered = remaining(g)
  expect(reactCell(g, a, 0.2).find((r) => r.id === path.rule.id)!.reason).toContain('覆盖')
  expect(remaining(g)).toBe(covered)
  s.liquids.delete(a)
  reactCell(g, a, 0.2)
  expect(remaining(g)).toBeLessThan(covered)
})

function route(divert: boolean, cold = false, hz = 30) {
  const g = drySite(),
    x = at(0, 1),
    d = at(1, 1)
  build(g, [
    ...shell(a, 2, 2, 1, 'insulated'),
    { ...panel(a, 2, 'baffle', 1, 0.5), span: divert ? 0.02 : 1 },
    panel(b, 2, 'valve', 1, 0.5),
  ])
  for (const id of [a, b, x, d]) setAirStock(g, id, { n2: 620 }, 1050)
  bed(g, b, 3)
  const m = measureReactions(g, b)
  let sent = 0,
    unspent = 0,
    supplied = 0
  for (let i = 0; i < 100; i++) {
    const amount = cold ? 80 : 25
    sent += emitGas(g, 14, 20, { steam: 1 }, amount, cold ? 120 : 960, false, 0, 12)
    const exit = readAir(g, x)
    unspent += withdrawAir(g, exit, amount) * (exit.fractions.steam ?? 0)
    const air = readAir(g, b)
    const heat = Math.min(1400, air.capacity * Math.max(0, 1050 - air.temp))
    supplied += heat
    setAirStock(g, b, airStock(air), air.temp + heat / air.capacity)
    for (let step = 0; step < hz / 5; step++) stepMedia(g, 1 / hz)
  }
  syncMeter(g)
  return {
    sent,
    unspent,
    supplied,
    t: readAir(g, b).temp,
    conversion: conversion(m, path).conversion!,
    steam: stock(g, b).steam,
  }
}
test('P5-C 同壳供料与供热上限，开短路、导流、冷进料', () => {
  const bypass = route(false),
    guided = route(true),
    flooded = route(true, true)
  expect(route(true, false, 60).conversion).toBeCloseTo(guided.conversion, 8)
  if (process.env.Z_METRICS) console.log({ bypass, guided, flooded })
  expect(guided.sent).toBe(bypass.sent)
  expect(guided.conversion - bypass.conversion).toBeGreaterThanOrEqual(0.05)
  expect(flooded.t).toBeLessThan(guided.t)
  expect(flooded.conversion).toBeLessThan(guided.conversion)
})

test('P5-D 共享限量、水煤气变换平衡、反向热效应与背压解除', () => {
  const g = drySite()
  build(g, shell(a, 1, 1, 1))
  const mix = (reverse: boolean) => {
    g.world.space.deposits.clear()
    bed(g)
    setAirStock(g, a, { co: 800, steam: 0.5 }, 1050)
    const rows = reactCell(
      g,
      a,
      5,
      undefined,
      spatialRules(reverse ? [...EMERGENT_RULES].reverse() : EMERGENT_RULES),
    )
    expect(rows.filter((r) => r.rate)).toHaveLength(2)
    expect(Object.values(stock(g)).every((n) => n >= 0)).toBe(true)
    return [stock(g), remaining(g), readAir(g, a).temp]
  }
  expect(mix(false)).toEqual(mix(true))
  g.world.space.deposits.clear()
  setAirStock(g, a, { co: 200, steam: 200, co2: 200, h2: 200 }, 726.85)
  expect(reactCell(g, a, 0.2).every((r) => !r.rate)).toBe(true)
  setAirStock(g, a, { co2: 600, h2: 600 }, 650)
  expect(reactCell(g, a, 0.2).every((r) => !r.rate)).toBe(true)
  setAirStock(g, a, { co2: 600, h2: 600 }, 900)
  const m = measureReactions(g, a)
  reactCell(g, a, 0.2)
  expect(m.net[shift.rule.id]).toBeLessThan(0)
  expect(m.heat[shift.rule.id]).toBeCloseTo((m.net[shift.rule.id]! * 14400) / shift.mol, 7)
  expect(readAir(g, a).temp).toBeLessThan(900)
  bed(g)
  setAirStock(g, a, { steam: 6500 }, 1050)
  expect(reactCell(g, a, 0.2)[0]!.reason).toContain('背压')
  expect(remaining(g)).toBe(1)
  withdrawAir(g, readAir(g, a), 5500)
  reactCell(g, a, 0.2)
  expect(remaining(g)).toBeLessThan(1)
})
test('P5-E 普通模式传送带、穿板及两种存档保留余料', async () => {
  const g = metricSite(),
    s = g.world.space
  build(g, [...shell(a, 1, 1, 1), panel(a, 3, 'charge')])
  const belt = place(g, -1, 0, 0, 'belt', 1)
  if (!isBelt(belt)) throw Error()
  g.runtime.creativeMode = false
  const m = measureReactions(g, a)
  for (let i = 0; i < 2; i++) {
    belt.item = { type: 'coal', temp: 80, progress: 0.99, fromDir: 3 }
    stepSimulation(g, 1 / 30)
    expect(belt.item).toBeNull()
  }
  expect(remaining(g)).toBeCloseTo(2)
  expect(m.feed.c).toBeCloseTo(c.mol * 2)
  expect(spatialBalance(g, [a]).moles.c).toBeCloseTo(c.mol * 2)
  s.deposits.get(a)!.temp = 1050
  setAirStock(g, a, { steam: 800 }, 1050)
  reactCell(g, a, 0.2)
  const n = remaining(g)
  expect(n).toBeLessThan(2)
  belt.dir = 3
  stepSimulation(g, 1 / 30)
  expect(belt.item?.type).toBe('coal')
  expect(remaining(g)).toBeCloseTo(n - 1, 9)
  expect(editSpace(g, [panel(a, DOWN, 'charge')]).ok).toBe(false)
  for (const r of await checkpoint(g)) {
    expect(remaining(r)).toBeCloseTo(n - 1, 9)
    expect(r.world.space.chemistry).toEqual(m)
    expect(r.world.space.panels.size).toBe(6)
    expect(recent(r, a)).toBeUndefined()
  }
})

test('P5-D 局部组分与热账闭合，平移换层和反向枚举一致', () => {
  const run = (id: number, hz: number) => {
    const g = drySite()
    build(g, shell(a, 1, 1, 2))
    build(g, [panel(at(0, 0, 1), DOWN, 'wall')])
    bed(g, id, 2)
    setAirStock(g, id, { steam: 800, co: 140, n2: 100 }, 1050)
    const m = measureReactions(g, id)
    const before = spatialBalance(g, [id])
    for (let i = 0; i < 4 * hz; i++) stepMedia(g, 1 / hz)
    const after = spatialBalance(g, [id])
    const predicted = { ...before.moles }
    let q = 0
    for (const [k, n] of Object.entries(m.net)) {
      const p = paths.find((p) => p.rule.id === k)!
      for (const [k, v] of Object.entries(p.nu)) predicted[k] = (predicted[k] ?? 0) + v * n
      q += m.heat[k]! + m.reference[k]!
    }
    for (const k of new Set([...Object.keys(predicted), ...Object.keys(after.moles)]))
      expect(after.moles[k] ?? 0).toBeCloseTo(predicted[k] ?? 0, 8)
    expect(after.heat - before.heat).toBeCloseTo(q, 6)
    return conversion(m, path).conversion
  }
  expect(run(a, 30)).toBeCloseTo(run(at(0, 0, 1), 60)!, 8)
})

test('P5 普通地图电热源、料带和气室重载后经完整模拟自动气化', async () => {
  const g = metricSite()
  build(g, [
    ...[0, 1, 2].map((dx) => ({ action: 'dig' as const, cell: at(dx, 0, -1) })),
    ...shell(a, 1, 1, 1, 'insulated'),
    panel(a, 3, 'charge'),
    { ...panel(a, DOWN, 'heat'), material: 'copper' },
  ])
  const heater = place(g, 0, 0, -1, 'smelter'),
    belt = place(g, -1, 0, 0, 'belt', 1)
  place(g, 1, 0, -1, 'terminal')
  place(g, 2, 0, -1, 'solar')
  if (heater.type !== 'smelter' || !isBelt(belt)) throw Error()
  heater.targetTempC = 1100
  heater.chamberTemp = 1050
  belt.item = { type: 'coal', temp: 940, progress: 0.97, fromDir: 3 }
  for (const p of g.world.space.panels.values()) p.temp = 950
  setAirStock(g, a, { steam: 1100 }, 940)
  g.runtime.creativeMode = false
  measureReactions(g, a)
  const [, pf] = await checkpoint(g)
  for (let i = 0; i < 30; i++) stepSimulation(pf, 1 / 30)
  const m = pf.world.space.chemistry!
  expect(m.feed.c).toBeCloseTo(c.mol, 8)
  expect(m.net[path.rule.id]).toBeGreaterThan(0)
  expect(stock(pf).h2).toBeGreaterThan(0)
  expect(m.heat[path.rule.id]).toBeLessThan(0)
  if (process.env.Z_METRICS) console.log('P5 live', conversion(m, path), stock(pf))
})
