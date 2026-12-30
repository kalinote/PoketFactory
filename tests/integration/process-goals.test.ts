import { test, expect } from 'vitest'
import {
  beginTrial,
  observeTrials,
  produced,
  recordTrial,
  sample,
  compare,
  trialStatus,
} from '@/progression/trials'
import { routes, reachable } from '@/progression/routes'
import { column, observe, H, tick, panel } from '../../scripts/column'
import { metricSite } from '../../scripts/metric-sites'
import { at, build, place } from './z-helpers'
import { faceKey, panelAt, siteOf } from '@/world/space/geometry'
import { bindProbe } from '@/simulation/fluid/probes'
import { measureReactions } from '@/simulation/space/reactionMeter'
import { reactCell, paths } from '@/simulation/space/chemistry'
import { setAirStock } from '@/simulation/environment/air'
import { addSolid } from '@/simulation/space/fusion'
import { charge } from '@/data/bed'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { sampleAllControls } from '@/simulation/fluid/control'
import { acknowledge } from '@/simulation/fluid/logic'
import { occupiedLevels } from '@/world/space/levels'
import { splitPaths } from '@/data/electrochem'
import { molesPerUnit } from '@/simulation/fluid/balance'
import { addLiquid } from '@/simulation/space/matter'
import { carryGrains } from '@/simulation/space/particles'
test('P7-A/B 气体正反向、矿石、合成物、跨相态和无源循环', () => {
  const g = metricSite(),
    list = routes(g),
    sources = reachable(list)
  expect(splitPaths.some((p) => p.cathode.key === 'h2')).toBe(true)
  expect(list.some((r) => r.from.includes('h2'))).toBe(true)
  for (const k of ['water', 'h2', 'steam', 'copper_ore', 'copper_ingot']) expect(sources.has(k), k).toBe(true)
  const r = list.find((a) => a.from.includes('copper_ingot') && a.tool === 'smelter')!
  expect(r.to.length).toBeGreaterThan(0)
  const loop = [
    { ...r, from: ['a'], to: ['b'] },
    { ...r, from: ['b'], to: ['a'] },
  ]
  expect(reachable(loop).size).toBe(0)
  expect(reachable([...loop, { ...r, from: [], to: ['b'] }]).get('a')).toBe(2)
})
test('P7-D 首馏分与回流用实际冷凝和采出对照，关闭出口不计预存物', () => {
  function run(open: number, first?: ReturnType<typeof sample>) {
    const g = column(open, 0, 'ch3oh', 'water', 2500, metricSite()),
      s = g.world.space,
      m = observe(g, 125)
    const initial = beginTrial(g, 'first', m.product, H, 'ch3oh')
    const batch = beginTrial(g, 'purify', m.product, H, 'ch3oh', undefined, undefined, first)
    expect(sample(s, batch)).toBeUndefined()
    for (let i = 0; i < 12000 && !m.reached; i++) {
      tick(g, 1 / 30)
      observeTrials(g, 1 / 30)
    }
    expect(initial.done).toBe(true)
    const result = sample(s, batch)!
    expect(result.score).toBeGreaterThan(0.3)
    if (first) {
      expect(compare(batch, result)).toBe('')
      expect(batch.done).toBe(true)
      expect(compare(batch, { ...result, amount: 1 })).toContain('还需')
      expect(compare(batch, { ...result, supply: { x: 12 } })).toContain('组成')
    }
    const saved = restoreJson(JSON.stringify(serializeGame(g)))
    expect(saved.world.space.projects).toEqual(s.projects)
    return result
  }
  const base = run(0)
  run(0.012, base)
}, 240000)
test('P7-D 反应区按累计净消耗，库存和倒流不计', () => {
  const g = metricSite(),
    s = g.world.space,
    cell = at()
  build(g, [panel(cell, 1, 'outlet')])
  const key = faceKey(s, cell, 1),
    c = charge('coal')!
  addSolid(s, cell, c.key, c.units, 1050)
  setAirStock(g, cell, { steam: 900 }, 1050)
  const path = paths.find((p) => p.rule.id === 'water_gas_reaction')!
  measureReactions(g, cell)
  const p = beginTrial(g, 'convert', key, cell, path.first, undefined, path.rule.id)
  recordTrial(s, key, { h2: 1 }, 2, true)
  expect(sample(s, p)).toBeUndefined()
  recordTrial(s, key, { h2: 1 }, -2, true)
  reactCell(g, cell, 0.2)
  expect(sample(s, p)).toBeUndefined()
  recordTrial(s, key, { h2: 1 }, 1, true)
  expect(sample(s, p)?.score).toBeGreaterThan(0)
  expect(restoreJson(JSON.stringify(serializeGame(g))).world.space.projects?.[0]).toEqual(p)
})
test('P7-D 滤网确有颗粒、流量下降、清洗和净流出', () => {
  const g = metricSite(),
    s = g.world.space
  build(g, [panel(at(), 1, 'sieve'), panel(at(1), 1, 'outlet')])
  const key = faceKey(s, at(1), 1),
    p = beginTrial(g, 'filter', key, at(), 'filter', faceKey(s, at(), 1))
  const filter = panelAt(s, at(), 1)!
  filter.rate = 25
  observeTrials(g, 1 / 30)
  expect(trialStatus(s, p)).toContain('溶解物')
  addLiquid(s, at(), { water: 10 }, 25)
  const group = s.liquids.get(at())!.layers[0]!.group
  s.grains.set(at(), [{ key: 'feso4', amount: 0.05, um: 300, temp: 25, group }])
  carryGrains(g, [{ from: at(), to: at(1), group, panel: filter, fraction: 1 }])
  filter.rate = 10
  observeTrials(g, 1 / 30)
  expect(p.stage).toBe(2)
  filter.clog = 0
  filter.rate = 25
  observeTrials(g, 1 / 30)
  expect(p.done).toBe(false)
  recordTrial(s, key, { water: 1 }, 1, false)
  observeTrials(g, 1 / 30)
  expect(p.done).toBe(true)
})
test('P7-D 保护前稳定，真实超温并复位，内循环无效，重载后连续净产出 30 秒', () => {
  let g = metricSite()
  build(g, [panel(at(), 1, 'outlet'), panel(at(), 3, 'heat')])
  const s = g.world.space,
    b = panelAt(s, at(), 3)!,
    t = place(g, 0, -1, 0, 'tank')
  if (t.type !== 'tank') throw Error()
  const sensor = {
    x: 14,
    y: 19,
    signal: 'temperature' as const,
    probe: bindProbe(g, { ...siteOf(at(0, -1)), kind: 'device' }),
    low: 40,
    high: 80,
    above: true,
    running: false,
  }
  s.nodes = [
    { id: 1, op: 'test', sensor, inputs: [] },
    { id: 2, op: 'not', inputs: [1] },
  ]
  b.control = { ...sensor, logic: 2, trip: 1 }
  const tag = bindProbe(g, { ...siteOf(at()), kind: 'panel', face: 3 }).tag!
  const key = faceKey(s, at(), 1)
  const p = beginTrial(g, 'guard', key, at(), 'h2o', tag)
  function flow(seconds: number, make = true) {
    for (let i = 0; i < seconds * 30; i++) {
      const space = g.world.space
      panelAt(space, at(), 3)!.driveRatio = 1
      sampleAllControls(g, occupiedLevels(g.world), 1 / 30)
      if (make) produced(space, at(), 'h2o', molesPerUnit('water'))
      recordTrial(space, key, { water: 1 }, 1, false)
      observeTrials(g, 1 / 30)
    }
  }
  flow(4, false)
  expect(p.stage).toBe(0)
  flow(4)
  expect(p.stage).toBe(1)
  t.temp = 100
  flow(1)
  expect(p.stage).toBe(2)
  t.temp = 25
  expect(acknowledge(g, b.control)).toBe(true)
  flow(15)
  g = restoreJson(JSON.stringify(serializeGame(g)))
  flow(14)
  expect(g.world.space.projects![0]!.done).toBe(false)
  flow(1)
  expect(g.world.space.projects![0]!.done).toBe(true)
})

import { processFault } from '@/world/space/survey'
import { C } from '../../scripts/column'
test('P7-C 仅在实际绕行或来气未冷凝且无冷量时指出相应面，恢复清除', () => {
  const g = column(0, 1),
    s = g.world.space
  observe(g)
  const bypass = panelAt(s, H, 1)!,
    cold = panelAt(s, C, 0)!
  bypass.gasRate = 1
  expect(processFault(g.world)).toMatchObject({ id: H, dir: 1 })
  bypass.gasRate = 0
  expect(processFault(g.world)).toBeUndefined()
  const inlet = panelAt(s, C, 5)!
  inlet.gasRate = inlet.cell === C ? -1 : 1
  expect(processFault(g.world)?.reason).toContain('冷端')
  cold.heat = -1
  expect(processFault(g.world)).toBeUndefined()
})
