import { screenLoad } from '@/world/space/links'
import './mat-fixtures'
import { expect, test } from 'vitest'
import { drySite, metricSite } from '../../scripts/metric-sites'
import { at, build, settle } from './z-helpers'
import { port, row } from './hyd-helpers'
import { shell, editSpace, type FaceEdit } from '@/world/space/edit'
import { compartment, residence } from '@/world/space/compartments'
import { faceKey, gasVolume, grainVolume, liquidAt, panelAt, UP, DOWN } from '@/world/space/geometry'
import { aperture, gasLink, openBand, traceRegion, wallBand } from '@/world/space/links'
import { stepLiquids } from '@/simulation/space/liquid'
import { stepSpatialHeat } from '@/simulation/space/thermal'
import { Contacts, heatLinks } from '@/simulation/space/contacts'
import { DewContacts, phaseContact } from '@/simulation/space/phase'
import { addLiquid } from '@/simulation/space/matter'
import { spatialBalance } from '@/simulation/fluid/balance'
import { stepHydraulics } from '@/simulation/hydraulics/solve'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { disperse } from '@/simulation/space/bubbles'
import { addGrain, backwash, carryGrains, stepParticles } from '@/simulation/space/particles'
import { dissolveSolids } from '@/simulation/space/solutions'
import { addSolid } from '@/simulation/space/fusion'
import { portView } from '@/simulation/hydraulics/inspection'
import { checkpoint } from './experiment'
import { CELL_L } from '@/data/scale'
import { plateCapacity } from '@/data/structure'
import { compileFluids, SOLUTIONS } from '@/data/fluids'
import { SUBSTANCES } from '@/data/substances'
import { groupOf, layer } from '@/simulation/fluid/liquids'

const A = at(),
  B = at(1),
  dt = 1 / 30
const face: FaceEdit = { ...port(0, 1, 'sieve'), height: 0.5, span: 1, pore: 100, porosity: 0.5 }
function chambers(properties: Partial<FaceEdit> = {}) {
  const g = drySite(),
    w = g.world,
    s = w.space
  build(g, [...shell(A, 2, 1, 1), { ...face, ...properties }])
  const p = panelAt(s, A, 1)!
  return { g, w, s, p }
}
test('P1-A/C 共享板分仓、导热、同一实体双向编辑、拆板及局部失效', () => {
  const { g, w, s, p } = chambers({ fitting: 'wall' })
  addLiquid(s, A, { heavy: 500 }, 55)
  addLiquid(s, B, { light: 400 }, 20)
  expect(compartment(w, A).cells).toEqual([A])
  expect(compartment(w, B).cells).toEqual([B])
  expect(panelAt(s, B, 3)).toBe(p)
  settle(g, 60)
  expect(liquidAt(s, A)).toBe(500)
  expect(s.liquids.get(B)!.layers[0]!.fluids).toEqual({ light: 400 })
  stepSpatialHeat(g, dt)
  expect(p.heat!).toBeLessThan(0)
  expect(p.otherHeat!).toBeGreaterThan(0)
  const before = spatialBalance(g, [A, B])
  const heat = plateCapacity(s.scale, p) * (p.temp - 25)
  const ledger = s.ledger.heatOut - s.ledger.heatIn
  const remove = build(g, [{ action: 'remove', cell: B, dir: 3 }])
  expect(compartment(w, A).cells).toEqual([A, B])
  expect(spatialBalance(g, [A, B])).toEqual(before)
  expect(s.ledger.heatOut - s.ledger.heatIn - ledger).toBeCloseTo(heat, 7)
  expect(remove.undo!()).toBe(true)
  expect(compartment(w, A).cells).toEqual([A])
  const key = faceKey(s, A, 1)
  build(g, [face])
  build(g, [{ ...face, cell: B, dir: 3, pore: 180 }])
  expect(s.panels.get(key)).toMatchObject({ cell: A, dir: 1, pore: 180 })
  expect(compartment(w, A).cells).toEqual([A])
  const failed = editSpace(g, [
    { ...face, pore: 1 },
    { ...face, pore: -1 },
  ])
  expect(failed.ok).toBe(false)
  expect(s.panels.get(key)!.pore).toBe(180)
})
test('P1-B 分段润湿，干湿开口互补，两侧等量反向', () => {
  const { g, w, s, p } = chambers()
  expect(gasLink(w, A, 1)).toBe(0.5)
  addLiquid(s, A, { heavy: CELL_L / 2 }, 25)
  expect(portView(g, p).wetArea).toBeCloseTo(0.375)
  expect(gasLink(w, A, 1)).toBeCloseTo(0.25)
  expect(gasLink(w, B, 3)).toBeCloseTo(0.25)
  stepLiquids(g, dt)
  expect(p.rate!).toBeGreaterThan(0)
  expect(s.currents.get(A)!.faces![1]).toBeCloseTo(-s.currents.get(B)!.faces![3]!)
  expect(liquidAt(s, A) + liquidAt(s, B)).toBeCloseTo(CELL_L / 2)
  addLiquid(s, A, { heavy: gasVolume(w, A) }, 25)
  expect(gasLink(w, A, 1)).toBe(0)
  p.opening = 0
  stepLiquids(g, dt)
  expect(p.rate).toBe(0)
  expect(gasLink(w, A, 1)).toBe(0)
})
test('P1-D 缺角、跨层、背面编辑，旧缓存与全量追踪一致', async () => {
  const g = metricSite(),
    w = g.world,
    s = w.space
  const top = at(0, 0, 1)
  build(g, [...shell(A, 2, 1, 1), ...shell(top, 1, 1, 1), { action: 'remove', cell: top, dir: DOWN }])
  expect(compartment(w, A).cells.sort()).toEqual([A, B, top].sort())
  build(g, [{ ...face, cell: top, dir: DOWN }])
  expect(compartment(w, A).cells).toEqual(traceRegion(w, A, 'shell').cells)
  expect(compartment(w, top).cells).toEqual([top])
  for (const state of await checkpoint(g)) {
    expect(panelAt(state.world.space, A, UP)).toMatchObject({ fitting: 'sieve', pore: 100 })
    expect(compartment(state.world, A).cells).toEqual([A, B])
  }
  expect(s.panels.size).toBeGreaterThan(0)
})
test('P2-A 局部面积与热量，板材和真实开孔互补', () => {
  function flux(opening: number, temp = 100) {
    const { g, s, p } = chambers({ fitting: 'baffle', pore: 0, porosity: 1, opening })
    addLiquid(s, A, { heavy: CELL_L }, temp)
    addLiquid(s, B, { heavy: CELL_L }, temp)
    expect(openBand(p, 0, 0.7) + wallBand(p, 0, 0.7)).toBeCloseTo(0.7)
    stepSpatialHeat(g, 1e-6)
    return -p.heat!
  }
  expect(flux(1)).toBeCloseTo(0)
  expect(flux(0) / flux(0.5)).toBeCloseTo(2, 3)
  expect(flux(0, 1)).toBeLessThan(0)
})
test('P2-B 纯配置挥发物与不可挥发液体，零、半、整界面及焓守恒', () => {
  function experiment(area: number, key = 'tracer') {
    const g = drySite(),
      s = g.world.space
    addLiquid(s, A, { [key]: 100 }, 60)
    setAirStock(g, A, { n2: 1500 }, 60)
    const energy = spatialBalance(g, [A]).heat
    phaseContact(g, A, dt, area)
    expect(spatialBalance(g, [A]).heat).toBeCloseTo(energy, 5)
    return s.ledger.vaporized
  }
  expect(experiment(0)).toBe(0)
  expect(experiment(1)).toBeGreaterThan(experiment(0.5))
  expect(experiment(1, 'heavy')).toBe(0)
})
test('P2-C 直通、绕行与停流，示踪抵达时间和出口温度', () => {
  const run = (bypass: boolean) => {
    const g = drySite(),
      s = g.world.space
    build(g, [
      ...shell(A, 2, 2, 1),
      { ...port(0, 1, 'baffle'), height: 0.5, span: 1, opening: bypass ? 1 : 0 },
    ])
    addLiquid(s, A, { tracer: 700 }, 75)
    for (const id of [at(0, 1), at(1, 1), B]) addLiquid(s, id, { water: 100 }, 25)
    let reached = 0,
      weighted = 0,
      thermal = 0
    // Collect the first 5 L of tracer at the outlet, independent of dilution.
    for (let i = 1; i <= 300 && reached < 5; i++) {
      stepLiquids(g, dt)
      stepSpatialHeat(g, dt)
      const out = s.liquids.get(B)!.layers[0]!
      const accepted = Math.max(0, Math.min(5, out.fluids.tracer ?? 0) - reached)
      reached += accepted
      weighted += i * dt * accepted
      thermal += (out.temp - 25) * accepted
    }
    expect(reached).toBeCloseTo(5)
    return { mean: weighted / reached, excess: thermal / reached }
  }
  const long = run(false),
    short = run(true)
  expect(long.mean).toBeGreaterThan(short.mean)
  expect(long.excess).toBeLessThan(short.excess)
  const { g, s, w, p } = chambers({ opening: 0 })
  addLiquid(s, A, { light: 300 }, 65)
  stepLiquids(g, dt)
  stepSpatialHeat(g, dt)
  expect(liquidAt(s, B)).toBe(0)
  expect(s.liquids.get(A)!.layers[0]!.temp).toBeLessThan(65)
  expect(residence(w, new Set([A]))).toBeNull()
  p.opening = 1
  stepLiquids(g, dt)
  expect(residence(w, new Set([A]))).toBeGreaterThan(0)
})
test('P2-D 多界面竞争同一小热容及库存，倒序对称，限额后再开放', () => {
  const { g, s } = chambers({ fitting: 'wall' })
  const plate = heatLinks(s)[0]!
  plate.p.temp = 80
  plate.cap = 10
  const insulated = new Contacts(),
    cold = layer({ water: 1 }, 20)
  insulated.add(plate, plate.p.cell, cold, 20, 10, 0, 60)
  insulated.commit(g, 60)
  expect(cold.temp).toBe(20)
  expect(plate.p.temp).toBe(80)
  for (const reverse of [false, true]) {
    const c = new Contacts(),
      source = plate.p
    source.temp = 100
    source.heat = source.otherHeat = 0
    plate.cap = 1
    plate.weight = 0
    const a = { ...layer({ water: 1 }, 0), capacity: 100 }
    const b = { ...layer({ water: 1 }, 0), capacity: 100 }
    for (const body of reverse ? [b, a] : [a, b])
      c.add(plate, source.cell, body, body.temp, body.capacity, 1e6, dt)
    c.commit(g, dt)
    expect(a.temp).toBeGreaterThan(0)
    expect(a.temp).toBeCloseTo(b.temp)
    expect(source.temp).toBeGreaterThanOrEqual(0)
    expect(source.temp + 100 * (a.temp + b.temp)).toBeCloseTo(100)
    expect(source.heat! * dt).toBeCloseTo(100 - source.temp)
  }
})
test('P2-D 争用同一份蒸气的两面冷壁按面积共享，停冷后让出份额', () => {
  for (const reverse of [false, true]) {
    for (const active of [true, false]) {
      const { g, s, p } = chambers({ fitting: 'wall' })
      const second = panelAt(s, A, UP)!
      setAirStock(g, A, { steam: 1500, n2: 100 }, 120)
      const before = spatialBalance(g, [A])
      const dew = new DewContacts()
      for (const panel of reverse ? [p, second] : [second, p])
        dew.add(g, A, panel, 1e7, panel === p || active ? 100 : 0, dt, () => {})
      dew.commit()
      expect(p.temp).toBeGreaterThan(25)
      if (active) expect(second.temp).toBeCloseTo(p.temp, 8)
      else expect(second.temp).toBe(25)
      const after = spatialBalance(g, [A])
      expect(after.heat + 1e7 * (p.temp - 25 + (second.temp - 25))).toBeCloseTo(before.heat, 4)
    }
  }
})
test('P3-A 改孔率、厚度、黏度与孔径，等压、反流和纯配置流体', () => {
  const flow = (props: Partial<FaceEdit>, key = 'heavy', l = 1000, r = 200) => {
    const { g, s, p } = chambers(props)
    if (l) addLiquid(s, A, { [key]: l }, 25)
    if (r) addLiquid(s, B, { [key]: r }, 25)
    stepLiquids(g, dt)
    return p.rate!
  }
  const normal = flow({})
  expect(normal).toBeGreaterThan(0)
  for (const f of [flow({ porosity: 0.1 }), flow({ pore: 50 }), flow({ thickness: 2 }), flow({}, 'thick')])
    expect(f).toBeLessThan(normal)
  expect(flow({ porosity: 0 })).toBe(0)
  expect(flow({}, 'heavy', 200, 200)).toBe(0)
  expect(flow({}, 'heavy', 200, 1000)).toBeCloseTo(-normal)
})
const grain = { group: groupOf('feso4'), key: 'feso4', um: 200, amount: 1, temp: 25 }
test('P3-B 同种溶质与两种粒级通过同一个网，守恒、竞争与再悬浮', () => {
  const { g, s, p } = chambers()
  addLiquid(s, A, { feso4: 1000 }, 25)
  addGrain(s, A, grain)
  addGrain(s, A, { ...grain, um: 50 })
  const before = spatialBalance(g, [A, B])
  stepLiquids(g, dt)
  expect(s.liquids.get(B)!.layers[0]!.fluids.feso4).toBeGreaterThan(0)
  expect(s.grains.get(B)!.every((a) => a.um === 50)).toBe(true)
  expect(screenLoad(s, p).held).toBeGreaterThan(0)
  const after = spatialBalance(g, [A, B])
  expect(after.moles.feso4).toBeCloseTo(before.moles.feso4!, 8)
  expect(after.heat).toBeCloseTo(before.heat, 5)
  addSolid(s, A, 'feso4', 50, 25)
  stepParticles(g, dt)
  expect(s.grains.get(A)!.some((a) => a.um === 240)).toBe(true)
  const stock = spatialBalance(g, [A, B]).moles.feso4!
  carryGrains(
    g,
    [1, 2].map(() => ({ from: A, to: B, group: grain.group, fraction: 1, panel: p })),
  )
  expect(spatialBalance(g, [A, B]).moles.feso4).toBeCloseTo(stock, 8)
})
test.each(['feso4', 'brine'])('P3-B/D3 仅配置的 %s 从析晶、卷起到截留，全程无颗粒注入', (key) => {
  const { g, s, p } = chambers()
  g.runtime.creativeMode = false
  addLiquid(s, A, { [key]: 1200 }, 5)
  const before = spatialBalance(g, [A, B])
  dissolveSolids(g, A)
  expect(s.deposits.get(A)!.liters).toBeGreaterThan(0)
  for (let i = 0; i < 12; i++) stepLiquids(g, dt)
  const out = s.grains.get(B)!
  expect(out.some((a) => a.key === key && a.um === 40)).toBe(true)
  expect(out.some((a) => a.um >= p.pore!)).toBe(false)
  expect(screenLoad(s, p).held).toBeGreaterThan(0)
  const after = spatialBalance(g, [A, B])
  for (const k of Object.keys(before.moles)) expect(after.moles[k]).toBeCloseTo(before.moles[k]!, 6)
  expect(after.heat).toBeCloseTo(before.heat, 4)
})
test('P3-C 完全堵塞、反冲洗、拆除、两种存档往返，满格不吞料', async () => {
  let g = metricSite()
  build(g, [...shell(A, 2, 1, 1), face])
  const key = faceKey(g.world.space, A, 1)
  addLiquid(g.world.space, A, { feso4: 500 }, 25)
  addLiquid(g.world.space, B, { feso4: 1400 }, 25)
  addGrain(g.world.space, A, { ...grain, face: key, amount: 2 })
  expect(screenLoad(g.world.space, panelAt(g.world.space, A, 1)!).held).toBe(2)
  for (let i = 0; i < 10; i++) {
    const [json, pf] = await checkpoint(g)
    for (const next of [json, pf]) {
      const s = next.world.space
      expect(s.grains.get(A)![0]!.amount).toBe(2)
      expect(aperture(panelAt(s, B, 3))).toBe(0)
    }
    g = i % 2 ? pf : json
  }
  const s = g.world.space,
    p = panelAt(s, A, 1)!
  setAirStock(g, A, { n2: 1500 }, 25)
  setAirStock(g, B, { n2: 1800 }, 25)
  for (let i = 0; i < 60; i++) backwash(g, dt)
  expect(aperture(p)).toBeGreaterThanOrEqual(0.475)
  expect(grainVolume(s, A)).toBeCloseTo(2)
  addGrain(s, A, { ...grain, face: key })
  const n = grainVolume(s, A)
  const remove = build(g, [{ action: 'remove', cell: B, dir: 3 }])
  expect(s.grains.get(A)!.every((a) => a.face === undefined)).toBe(true)
  expect(grainVolume(s, A)).toBeCloseTo(n)
  expect(remove.undo!()).toBe(true)
  expect(s.grains.get(A)!.some((a) => a.face === key)).toBe(true)
  addLiquid(s, B, { feso4: gasVolume(g.world, B) }, 25)
  carryGrains(g, [{ from: A, to: B, group: grain.group, fraction: 1 }])
  expect(grainVolume(s, A)).toBeCloseTo(n)
})
test('P3-C 同压差下堵网、断流、湿洗恢复与 30/60 Hz 对照', () => {
  function run(hz: number, held: number, wash = false) {
    const { g, s, p } = chambers()
    const key = faceKey(s, A, 1)
    if (held) addGrain(s, A, { ...grain, face: key, amount: held })
    addLiquid(s, A, { feso4: 1000 }, 25)
    addLiquid(s, B, { feso4: 250 }, 25)
    screenLoad(s, p)
    const press = (id: number, ratio: number) =>
      setAirStock(g, id, { n2: gasVolume(g.world, id) * ratio }, 25)
    if (wash) {
      press(A, 1)
      press(B, 1.5)
      for (let i = 0; i < hz * 2; i++) backwash(g, 1 / hz)
      expect(screenLoad(s, p).held).toBeLessThan(1e-6)
    }
    press(A, 1)
    press(B, 1)
    stepLiquids(g, 1 / hz)
    const first = p.rate!
    for (let i = 1; i < hz; i++) stepLiquids(g, 1 / hz)
    expect(liquidAt(s, A) + liquidAt(s, B)).toBeCloseTo(1250, 6)
    return { first, depth: liquidAt(s, A) / CELL_L }
  }
  const clean = run(30, 0),
    middle = run(30, 0.75)
  expect(middle.first).toBeGreaterThan(0)
  expect(middle.first).toBeLessThan(clean.first)
  expect(run(30, 1.5).first).toBe(0)
  expect(run(30, 1.5, true).first).toBeGreaterThanOrEqual(clean.first * 0.95)
  expect(Math.abs(run(60, 0).depth - clean.depth)).toBeLessThanOrEqual(0.02)
})
test('P3-D 液封、气泡面积和分压，断气不留虚拟界面', () => {
  const { g, s, p } = chambers({ fitting: 'diffuser', height: 0.1, span: 0.1, pore: 2000 })
  addLiquid(s, B, { heavy: 1500 }, 25)
  setAirStock(g, A, { n2: 2250 }, 25)
  expect(disperse(g, dt)).toBeUndefined()
  expect(gasLink(g.world, A, 1)).toBe(0)
  setAirStock(g, A, { n2: 4500 }, 25)
  const before = spatialBalance(g, [A, B])
  expect(disperse(g, dt)!.get(B)).toBeGreaterThan(0)
  expect(p.bubbleRate).toBeGreaterThan(0)
  const after = spatialBalance(g, [A, B])
  expect(after.heat).toBeCloseTo(before.heat, 5)
  expect(after.moles.n2).toBeCloseTo(before.moles.n2!, 7)
  p.opening = 0
  disperse(g, dt)
  expect(p.bubbleArea).toBe(0)
  expect(readAir(g, A).amountSL).toBeLessThan(4500)
})
test('P3 液柱管路逐段输送、首步不穿透，非颗粒数据不能冒充筛分属性', () => {
  const { g, s } = row(0.9, 0.1, 'pipe', true)
  addGrain(s, A, { ...grain, group: groupOf('water') })
  stepHydraulics(g, dt)
  expect(grainVolume(s, B)).toBeGreaterThan(0)
  expect(grainVolume(s, at(4))).toBe(0)
  for (let i = 0; i < 20; i++) stepHydraulics(g, dt)
  expect(grainVolume(s, at(4))).toBeGreaterThan(0)
  expect(
    Array.from(s.grains.values())
      .flat()
      .reduce((n, a) => n + a.amount, 0),
  ).toBeCloseTo(1)
  const salt = SOLUTIONS.feso4!
  expect(() =>
    compileFluids(SUBSTANCES, {
      ...SOLUTIONS,
      feso4: { ...salt, precipitation: { ...salt.precipitation!, particles: [[0, 1]] } },
    }),
  ).toThrow(/粒径/)
})
