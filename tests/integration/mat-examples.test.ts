import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import type { GameState } from '@/core/types/game'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { spatialBalance, addMoles } from '@/simulation/fluid/balance'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { injectLiquid } from '@/simulation/space/liquid'
import { clearance } from '@/world/space/links'
import { buildingAt, liquidAt, panelAt } from '@/world/space/geometry'
import { stepSimulation } from '@/simulation/step'
import { at, bottom, build, run, measureLab } from './z-helpers'
import { checkpoint } from './experiment'
import layers from '../../docs/examples/mat-layers.txt?raw'
import distil from '../../docs/examples/mat-distil.txt?raw'
import casting from '../../docs/examples/mat-casting.txt?raw'
import salt from '../../docs/examples/mat-salt.txt?raw'

async function load(code: string) {
  const g = createGame()
  await decodeAndApplySaveString(g, code.trim())
  return g
}
function pipe(g: GameState, x: number) {
  const b = buildingAt(g.world, at(x))
  if (b?.type !== 'pipe') throw Error('缺管')
  return b
}

test('M7 存档 · 高低两口从不同液层取样', async () => {
  const g = await load(layers)
  run(g, 2)
  const hi = pipe(g, 1),
    lo = pipe(g, -1)
  expect(hi.fluids.hexadecane).toBeGreaterThan(0)
  expect(lo.fluids.water).toBeGreaterThan(0)
  expect(lo.fluids.ch3oh).toBeGreaterThan(0)
  expect(lo.fluids.water! / lo.fluids.ch3oh!).toBeCloseTo(3, 4)
  expect(hi.fluids.water).toBeUndefined()
  expect(lo.fluids.hexadecane).toBeUndefined()
  measureLab('M7.layers', { upper: hi.fluids.hexadecane, lower: lo.volL })
})

test('M7 存档 · 实际热源和高位气阀，首批 5% 冷凝液富集甲醇，热端贫化', async () => {
  const g = await load(distil),
    s = g.world.space
  const total = () => spatialBalance(g, [at(), at(1)]).moles
  const initial = total(),
    limit = (initial.h2o! + initial.ch3oh!) * 0.05
  const liquid = (id: number) => addMoles({}, s.liquids.get(id)?.layers[0]?.fluids ?? {})
  const fraction = (id: number) => liquid(id).ch3oh! / getFluidTotal(liquid(id))
  let time = 0
  expect(fraction(at())).toBeCloseTo(0.3, 9)
  while (getFluidTotal(liquid(at(1))) < limit && time < 30) {
    stepSimulation(g, 1 / 30)
    time += 1 / 30
  }
  expect(time).toBeLessThan(30)
  expect(fraction(at(1))).toBeGreaterThan(0.3)
  expect(fraction(at())).toBeLessThan(0.3)
  expect(total().ch3oh).toBeCloseTo(90, 6)
  expect(total().h2o).toBeCloseTo(210, 6)
  measureLab('M7.distil', {
    time,
    collected: getFluidTotal(liquid(at(1))),
    cold: fraction(at(1)),
    hot: fraction(at()),
  })
}, 30000)

test('M7 存档 · 冷模逐步堵塞，恢复存档后开启热桥，原口自动复流', async () => {
  const g = await load(casting),
    s = g.world.space
  const p = panelAt(s, at(), 1)!
  const ratio = () => clearance(g.world, at(), 1, p)
  const before = spatialBalance(g, [at()]).moles.pb
  expect(ratio()).toBe(1)
  run(g, 0.5)
  const half = ratio()
  expect(half).toBeGreaterThan(0)
  expect(half).toBeLessThan(1)
  expect(p.rate).toBeGreaterThan(0)
  run(g, 14.5)
  expect(ratio()).toBe(0)
  expect(p.rate).toBe(0)
  expect(liquidAt(s, at())).toBe(0)
  const [json, pf] = await checkpoint(g)
  for (const game of [json, pf]) {
    run(game, 1)
    expect(panelAt(game.world.space, at(), 1)?.rate).toBe(0)
    build(game, [{ ...bottom, opening: 1 }])
    run(game, 5)
    const end = game.world.space,
      out = pipe(game, 1)
    expect(end.deposits.size).toBe(0)
    expect(out.fluids.molten_lead).toBeGreaterThan(1)
    expect(panelAt(end, at(), 1)?.rate).toBeGreaterThan(0)
    const m = spatialBalance(game, [at()]).moles
    for (const f of [out.fluids, out.frozen, out.held]) if (f) addMoles(m, f)
    expect(m.pb).toBeCloseTo(before!, 6)
    measureLab('M7.cast', { half, output: out.fluids.molten_lead, recovered: m.pb })
  }
}, 60000)

test('M7 存档 · 加热析晶，关热桥降温，补水复溶', async () => {
  const g = await load(salt),
    s = g.world.space
  const initial = spatialBalance(g, [at()]).moles.feso4!
  run(g, 42)
  const dry = s.deposits.get(at())!.amounts.feso4!
  expect(dry).toBeGreaterThan(0.1)
  expect(spatialBalance(g, [at()]).moles.feso4).toBeCloseTo(initial, 7)
  build(g, [{ ...bottom, opening: 0 }])
  run(g, 15)
  expect(injectLiquid(g, at(), { water: 10 }, 25, 12)).toBe(10)
  run(g, 1)
  expect(s.deposits.get(at())?.amounts.feso4 ?? 0).toBeCloseTo(0, 7)
  expect(spatialBalance(g, [at()]).moles.feso4).toBeCloseTo(initial, 7)
  measureLab('M7.salt', { dryKg: dry * 0.25, dissolvedMol: initial })
}, 60000)
