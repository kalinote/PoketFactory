import './mat-fixtures'
import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { P_ATM_BAR } from '@/data/balance'
import { FLUIDS, LIQUID_KEYS } from '@/data/fluids'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { mixtureCapacity } from '@/simulation/thermal/physics'
import { liquidHead } from '@/simulation/fluid/liquids'
import { pumpWater } from '@/simulation/fluid/pump'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { fluidEnthalpy, spatialBalance } from '@/simulation/fluid/balance'
import { facePressure, injectLiquid, stepLiquids } from '@/simulation/space/liquid'
import { injectSolid } from '@/simulation/space/fusion'
import { clearance } from '@/world/space/links'
import { sampleLiquid } from '@/simulation/space/matter'
import { stepPorts, drainAt } from '@/simulation/space/ports'
import { shell, type FaceEdit } from '@/world/space/edit'
import { liquidAt, siteOf, DOWN, UP, panelAt } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { setBuildingAt } from '@/world/grid'
import { at, build, lab, settle, measureLab } from './z-helpers'
import { checkpoint } from './experiment'

const inlet: FaceEdit = { action: 'panel', cell: at(), material: 'iron', dir: 3, fitting: 'inlet', height: 0 }
const outlet: FaceEdit = { ...inlet, dir: 1, fitting: 'outlet' }
function pipe(g: GameState, id: number, fluids: Amounts = {}, pressure = 0) {
  const b = createBuilding('pipe', 1)
  const { x, y, z } = siteOf(id)
  if (b.type !== 'pipe') throw Error()
  b.fluids = fluids
  b.temp = 25
  b.pressure = pressure
  syncLegacyFluidFields(b)
  setBuildingAt(atLevel(g, z), x, y, b)
  return b
}

test.each(LIQUID_KEYS)('M1.1 未发生相变的 %s 可经进料口、底部出料口与泵双向回收', (key) => {
  const g = lab(),
    s = g.world.space
  build(g, [...shell(at(), 1, 1, 1), inlet, outlet])
  const src = pipe(g, at(-1), { [key]: 10 }, 2)
  const dest = pipe(g, at(1))
  stepPorts(g, 1)
  expect(src.volL).toBe(0)
  expect(sampleLiquid(s, at())?.fluids).toEqual({ [key]: 10 })
  setAirStock(g, at(), { n2: 2000 }, 25)
  stepPorts(g, 1)
  expect(dest.fluids).toEqual({ [key]: 10 })
  expect(s.liquids.size).toBe(0)
  build(g, [{ ...outlet, fitting: 'pipe' }])
  injectLiquid(g, at(), { [key]: 10 }, 25, 5)
  const pump = createBuilding('pump', 1)
  setBuildingAt(g, 14, 20, pump)
  pump.powered = true
  pump.powerRatio = 1
  pumpWater(g, 1)
  pumpWater(g, 1)
  expect(dest.fluids[key]).toBeCloseTo(20, 9)
  expect(s.materials.in[key]).toBeCloseTo(20, 9)
  expect(s.materials.out[key]).toBeCloseTo(20, 9)
  expect(s.ledger.carriedIn).toBeCloseTo(s.ledger.carriedOut, 6)
  expect(fluidEnthalpy(dest.fluids, dest.temp)).toBeCloseTo(s.ledger.carriedOut + s.ledger.pumpHeat, 6)
  expect(liquidAt(s, at())).toBeCloseTo(0, 9)
})

test('M1.2 同时抽取同层混液不超领，满罐、关阀和低压拒收不扣料', () => {
  const g = lab(),
    s = g.world.space
  build(g, [...shell(at(), 1, 1, 1), outlet, { ...outlet, dir: 3 }])
  const left = pipe(g, at(-1)),
    right = pipe(g, at(1))
  injectLiquid(g, at(), { water: 7, ch3oh: 3 }, 25, 5)
  setAirStock(g, at(), { n2: 2000 }, 25)
  stepPorts(g, 1)
  for (const b of [left, right]) expect(b.fluids).toEqual({ water: 3.5, ch3oh: 1.5 })
  expect(s.liquids.size).toBe(0)
  build(g, [
    { ...inlet, opening: 0 },
    { ...outlet, opening: 0 },
  ])
  stepPorts(g, 1)
  expect(left.volL).toBe(5)
  build(g, [inlet])
  stepPorts(g, 1)
  expect(left.volL).toBe(5)
  setAirStock(g, at(), {}, 25)
  expect(injectLiquid(g, at(), { water: 1000 }, 25, 5)).toBe(1000)
  left.pressure = 3
  stepPorts(g, 1)
  expect(left.volL).toBe(5)
  expect(liquidAt(s, at())).toBe(1000)
  expect(drainAt(g, at(-1))).toContain('5 L')
  expect(s.liquids.get(at(-1))?.layers[0]?.fluids).toEqual({ water: 3.5, ch3oh: 1.5 })
})

test('M1.3 新物质的不同液层和温度经 JSON 和 PF 恢复', async () => {
  const g = lab()
  build(g, shell(at(), 1, 1, 1))
  injectLiquid(g, at(), { tracer: 7.125 }, 42, 5)
  injectLiquid(g, at(), { heavy: 3.25 }, 16, 5)
  for (const copy of await checkpoint(g)) {
    expect(copy.world.space.liquids).toEqual(g.world.space.liquids)
    expect(copy.world.space.materials).toEqual(g.world.space.materials)
  }
})

test.each(['water', 'ch3oh', 'molten_iron', 'heavy'])(
  'M2.1 %s 一格静压同时决定底孔读数和跨层提升门槛',
  (key) => {
    const g = lab()
    build(g, shell(at(), 1, 1, 2))
    const expected = FLUIDS[key]!.density * 0.0981
    injectLiquid(g, at(), { [key]: 1000 }, 25, 3)
    setAirStock(g, at(0, 0, 1), { n2: 1000 }, 25)
    expect(facePressure(g, at(), DOWN, 0) - P_ATM_BAR).toBeCloseTo(expected, 8)
    measureLab('M2.1-' + key, { head: facePressure(g, at(), DOWN, 0) - P_ATM_BAR })
    build(g, [{ ...inlet, dir: UP, fitting: 'pipe' }])
    const src = pipe(g, at(), { [key]: 12 }, expected - 0.001),
      dest = pipe(g, at(0, 0, 1))
    stepPorts(g, 0.1)
    expect(dest.volL).toBe(0)
    src.pressure = expected + 0.05
    stepPorts(g, 0.1)
    expect(dest.volL).toBeGreaterThan(0)
    expect(dest.volL + src.volL).toBeCloseTo(12, 8)
  },
)

test('M2.2 同密度固定压差三十秒，黏度十倍时流量较小', () => {
  function measure(k: string, rate: number) {
    const g = lab()
    build(g, [...shell(at(), 2, 1, 1), { ...inlet, dir: 1, fitting: 'pipe', opening: 0.05 }])
    const a = pipe(g, at(), { [k]: 90 }, 0.03),
      b = pipe(g, at(1))
    for (let i = 0; i < 30 * rate; i++) stepPorts(g, 1 / rate)
    expect(a.volL + b.volL).toBeCloseTo(90, 7)
    return b.volL
  }
  const thin = FLUIDS.heavy!,
    thick = FLUIDS.thick!
  const baseline = measure('heavy', 30),
    slow = measure('thick', 30)
  expect(baseline).toBeGreaterThan(slow * 3)
  expect(measure('heavy', 60)).toBeCloseTo(baseline, 7)
  expect(measure('thick', 60)).toBeCloseTo(slow, 7)
  // Swap only viscosity in the isolated test registry; both IDs stay put.
  const a = thin.viscosity,
    b = thick.viscosity
  try {
    thin.viscosity = b
    thick.viscosity = a
    const reversed = measure('heavy', 30)
    expect(reversed).toBeCloseTo(slow, 7)
    expect(measure('thick', 30)).toBeCloseTo(baseline, 7)
    measureLab('M2.2', { baseline, slow, reversed })
  } finally {
    thin.viscosity = a
    thick.viscosity = b
  }
})

test.each(['water', 'ch3oh'])('M2.3 %s 连通池恒温平衡，气体反压与开阀恢复', (key) => {
  const g = lab()
  const valve: FaceEdit = { ...outlet, fitting: 'valve', height: 0.05 }
  build(g, [...shell(at(), 3, 1, 1), valve])
  injectLiquid(g, at(), { [key]: 750 }, 25, 8)
  setAirStock(g, at(), { n2: 250 }, 25)
  settle(g, 5)
  expect(liquidAt(g.world.space, at())).toBeGreaterThan(600)
  build(g, [
    { ...valve, dir: UP },
    { ...valve, cell: at(1), dir: UP },
  ])
  settle(g, 280)
  const ids = [at(), at(1), at(2)]
  for (const id of ids) expect(Math.abs(liquidAt(g.world.space, id) - 250)).toBeLessThan(20)
  expect(ids.reduce((n, id) => n + liquidAt(g.world.space, id), 0)).toBeCloseTo(750, 7)
})

test('M3.1 互溶组按热容混合，各高度取样相同', () => {
  const g = lab(),
    s = g.world.space
  build(g, shell(at(), 1, 1, 1))
  injectLiquid(g, at(), { water: 300 }, 30, 5)
  injectLiquid(g, at(), { ch3oh: 200 }, 10, 5)
  const ac = mixtureCapacity({ water: 300 }),
    bc = mixtureCapacity({ ch3oh: 200 })
  for (const h of [50, 450]) {
    const l = sampleLiquid(s, at(), h)!
    expect(l.fluids).toEqual({ water: 300, ch3oh: 200 })
    expect(l.temp).toBeCloseTo((30 * ac + 10 * bc) / (ac + bc), 9)
  }
})

test('M3.2 400 L 重液、300 L 轻液和 300 L 气隙，孔位选择相态', () => {
  const g = lab(),
    s = g.world.space
  build(g, [
    ...shell(at(), 1, 1, 1),
    { ...outlet, height: 0.2 },
    { ...outlet, dir: 3, height: 0.55 },
    { ...outlet, dir: 2, height: 0.85 },
  ])
  injectLiquid(g, at(), { light: 300, heavy: 400 }, 25, 6)
  expect(readAir(g, at()).volumeL).toBe(300)
  expect(facePressure(g, at(), DOWN, 0) - readAir(g, at()).pressure).toBeCloseTo(
    (0.4 * 1.4 + 0.3 * 0.6) * 0.0981,
    7,
  )
  const heavy = pipe(g, at(1)),
    light = pipe(g, at(-1)),
    gas = pipe(g, at(0, 1))
  stepPorts(g, 0.1)
  expect(Object.keys(heavy.fluids)).toEqual(['heavy'])
  expect(Object.keys(light.fluids)).toEqual(['light'])
  expect(gas.fluids.n2).toBeGreaterThan(0)
  expect(panelAt(s, at(), 2)?.medium).toBe('gas')
  // Maintain a feed of pressurized gas over the draining layers.
  for (let i = 0; i < 40; i++) {
    setAirStock(g, at(), { n2: 1300 }, 25)
    stepPorts(g, 0.1)
  }
  expect(panelAt(s, at(), 3)?.medium).toBe('gas')
})
test.each([true, false])('M3.3 满格交换、隔板隔离和倒序插入 %s', (closed) => {
  for (const reverse of [true, false]) {
    const g = lab(),
      s = g.world.space
    const high = at(0, 0, 1)
    build(g, [
      ...shell(at(), 1, 1, 2),
      ...(closed ? [{ ...inlet, dir: UP as typeof UP, fitting: 'wall' as const }] : []),
    ])
    const ids = [at(), high]
    if (reverse) ids.reverse()
    for (const id of ids) {
      setAirStock(g, id, {}, 25)
      expect(injectLiquid(g, id, { [id === at() ? 'light' : 'heavy']: 1000 }, 25, 8)).toBe(1000)
    }
    const before = spatialBalance(g, ids)
    for (let i = 0; i < 120; i++) stepLiquids(g, 1 / 30)
    const after = spatialBalance(g, ids)
    expect(sampleLiquid(s, at())?.fluids[closed ? 'light' : 'heavy']).toBeCloseTo(1000, 6)
    expect(after.heat).toBeCloseTo(before.heat, 4)
    for (const k of Object.keys(before.moles)) expect(after.moles[k]).toBeCloseTo(before.moles[k]!, 6)
  }
})
test('M1.2 同压两路进料均分密闭气隙可压缩空间', () => {
  const g = lab()
  build(g, [...shell(at(), 1, 1, 1), { ...inlet, height: 0.95 }, { ...inlet, dir: 1, height: 0.95 }])
  setAirStock(g, at(), { n2: 1000 }, 25)
  const left = pipe(g, at(-1), { water: 20 }, 0.01),
    right = pipe(g, at(1), { water: 20 }, 0.01)
  stepPorts(g, 2)
  const room = (1000 * 0.01) / (P_ATM_BAR + 0.01)
  expect(left.volL).toBeCloseTo(20 - room / 2, 8)
  expect(right.volL).toBeCloseTo(20 - room / 2, 8)
  expect(liquidAt(g.world.space, at())).toBeCloseTo(room, 8)
  expect(readAir(g, at()).pressure).toBeCloseTo(P_ATM_BAR + 0.01, 8)
})

// Include a stroke where neither port alone can reach the next layer.
test.each([
  [0.5, 2],
  [7.5, 2],
  [7.5, 1],
] as const)('M1.2 同压双口跨层，余隙 %s L、冲程 %s 秒，压缩一次并核对库存', (gap, dt) => {
  const g = lab()
  const base = at(),
    top = at(0, 0, 1)
  build(g, [...shell(base, 1, 1, 2), { ...inlet, height: 0.5 }, { ...inlet, dir: 1, height: 0.5 }])
  expect(injectLiquid(g, base, { water: 1000 - gap }, 25, 3)).toBeCloseTo(1000 - gap, 8)
  setAirStock(g, base, { n2: gap }, 25)
  setAirStock(g, top, { n2: 1000 }, 25)
  const pressure = liquidHead({ water: 1 }) * 0.5 + 0.01
  const left = pipe(g, at(-1), { water: 20 }, pressure)
  const right = pipe(g, at(1), { water: 20 }, pressure)
  const before = g.world.space.ledger.pipeIn
  stepPorts(g, dt)
  const room = ((1000 + gap) * 0.01) / (P_ATM_BAR + 0.01)
  expect(left.volL).toBeCloseTo(20 - room / 2, 8)
  expect(right.volL).toBeCloseTo(20 - room / 2, 8)
  expect(g.world.space.ledger.pipeIn - before).toBeCloseTo(room, 8)
  expect(liquidAt(g.world.space, base)).toBeCloseTo(1000, 8)
  expect(liquidAt(g.world.space, top)).toBeCloseTo(room - gap, 8)
  expect(readAir(g, top).amountSL).toBeCloseTo(1000 + gap, 8)
  expect(readAir(g, top).pressure).toBeCloseTo(P_ATM_BAR + 0.01, 8)
})

test('M3.2 宽口同时跨过两液层，按接触截面分别取料和计量', async () => {
  const g = lab(),
    s = g.world.space
  build(g, [...shell(at(), 1, 1, 1), { ...outlet, height: 0.4, span: 0.2 }])
  const dest = pipe(g, at(1))
  injectLiquid(g, at(), { light: 300, heavy: 400 }, 25, 6)
  stepPorts(g, 0.1)
  expect(dest.fluids.heavy).toBeCloseTo(4, 8)
  expect(dest.fluids.light).toBeCloseTo(4, 8)
  expect(liquidAt(s, at())).toBeCloseTo(692, 8)
  const port = panelAt(s, at(), 1)!
  expect(port.rates!.light).toBeCloseTo(40, 8)
  expect(port.rates!.heavy).toBeCloseTo(40, 8)
  for (const copy of await checkpoint(g)) expect(panelAt(copy.world.space, at(), 1)!.span).toBeCloseTo(0.2, 9)
})

test.each([0, 100, 150, 200, 250])('M5.2 沉积占用 %i L 后截面和流量同步减少', (bed) => {
  const g = lab(),
    s = g.world.space
  build(g, [...shell(at(), 1, 1, 1), { ...outlet, height: 0.15, span: 0.1 }])
  const dest = pipe(g, at(1))
  expect(injectSolid(g, at(), 'heavy', bed, 25)).toBeCloseTo(bed, 8)
  injectLiquid(g, at(), { light: 400 }, 25, 6)
  stepPorts(g, 0.1)
  const port = panelAt(s, at(), 1)!
  const ratio = Math.max(0, Math.min(1, (200 - bed) / 100))
  expect(clearance(g.world, at(), 1, port)).toBeCloseTo(ratio, 8)
  expect(dest.volL).toBeCloseTo(8 * ratio, 8)
  expect(liquidAt(s, at()) + dest.volL).toBeCloseTo(400, 8)
})
