import { expect, test } from 'vitest'
import { LIQUID_KEYS, FLUIDS } from '@/data/fluids'
import { exchangeSolids } from '@/simulation/space/fusion'
import { dissolveSolids } from '@/simulation/space/solutions'
import { phaseContact } from '@/simulation/space/phase'
import { P_ATM_BAR } from '@/data/balance'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { addMoles, spatialBalance } from '@/simulation/fluid/balance'
import { injectLiquid, stepLiquids } from '@/simulation/space/liquid'
import { injectSolid } from '@/simulation/space/fusion'
import { stepSimulation } from '@/simulation/step'
import { shell } from '@/world/space/edit'
import { cellVolume, liquidAt, gasVolume, depositAt } from '@/world/space/geometry'
import { at, build, lab, measureLab, mixedLab } from './z-helpers'
import { checkpoint } from './experiment'

test('M7.2 48 格混液罐破开六块顶板，气隙不出现压力尖峰，混液不发生假凝固', async () => {
  const { g, ids, holes } = mixedLab()
  const w = g.world,
    s = w.space
  const all = [...s.liquids.keys()]
  const before = spatialBalance(g, all)
  expect(ids).toHaveLength(24)
  expect(holes).toHaveLength(6)
  expect(all).toHaveLength(48)
  for (const id of ids) expect(readAir(g, id).pressure).toBeCloseTo(2 * P_ATM_BAR, 8)
  let max = 0,
    peak = 0,
    recovery = Infinity,
    hidden = 0
  for (let i = 0; i < 30 * 20; i++) {
    if (i === 300) build(g, holes)
    stepSimulation(g, 1 / 30)
    for (const id of all) {
      const a = readAir(g, id)
      const over = liquidAt(s, id) + depositAt(s, id) - cellVolume(w, id)
      max = Math.max(max, over)
      peak = Math.max(peak, a.pressure)
      if (a.volumeL === 0) hidden = Math.max(hidden, a.amountSL)
    }
    if (i >= 300 && ids.every((id) => Math.abs(readAir(g, id).pressure / P_ATM_BAR - 1) < 0.02))
      recovery = Math.min(recovery, (i - 299) / 30)
  }
  expect(peak).toBeLessThan(3)
  expect(recovery).toBeLessThan(10)
  expect(max).toBeLessThan(1e-7)
  expect(hidden).toBeLessThan(1e-8)
  expect(s.deposits.size).toBe(0)
  expect(s.materials.frozen).toEqual({})
  // Cover all recipients, including gas outside the tank and the mapped sky.
  const end = spatialBalance(g, new Set([...all, ...w.media.keys()]))
  addMoles(end.moles, w.atmosphere.exported)
  addMoles(end.moles, w.atmosphere.imported, -1)
  for (const k of ['ch3oh', 'c16h34', 'feso4']) {
    expect(Math.abs(end.moles[k]! / before.moles[k]! - 1)).toBeLessThan(0.0001)
  }
  for (const copy of await checkpoint(g)) {
    expect(copy.world.space.liquids.size).toBe(s.liquids.size)
    expect(spatialBalance(copy, all).heat).toBeCloseTo(spatialBalance(g, all).heat, 4)
  }
  measureLab('M7.mixed', { max, peak, hidden, recovery, initial: before.moles.ch3oh, final: end.moles.ch3oh })
}, 90000)

test('M7.2 多层混液、盐、沉积、微量气体十次双格式往返，恢复首步与连续求解一致', async () => {
  const g = lab(),
    ids = [at(), at(1)]
  build(g, shell(at(), 2, 1, 1))
  for (const id of ids) setAirStock(g, id, { ar: 1e-8, n2: 800, co2: 4 }, 28.713)
  injectSolid(g, at(), 'molten_lead', 93.125, 28)
  injectLiquid(g, at(), { water: 203.981, ch3oh: 70.287, feso4: 50.42, hexadecane: 23.3 }, 27.453, 6)
  injectLiquid(g, at(1), { carbonated_water: 35, water: 70 }, 29, 6)
  for (let i = 0; i < 7; i++) stepSimulation(g, 1 / 30)
  const before = spatialBalance(g, ids)
  let copy = g
  for (let i = 0; i < 10; i++) {
    const [json, pf] = await checkpoint(copy)
    for (const candidate of [json, pf]) {
      expect(spatialBalance(candidate, ids)).toEqual(before)
      expect(candidate.world.space.materials).toEqual(g.world.space.materials)
      expect(candidate.world.space.liquids).toEqual(g.world.space.liquids)
      expect(candidate.world.space.deposits).toEqual(g.world.space.deposits)
    }
    copy = i % 2 ? pf : json
  }
  for (const state of [g, copy]) stepSimulation(state, 1 / 30)
  const expected = spatialBalance(g, ids),
    actual = spatialBalance(copy, ids)
  expect(actual.heat).toBeCloseTo(expected.heat, 5)
  for (const [k, n] of Object.entries(expected.moles)) expect(actual.moles[k]).toBeCloseTo(n, 8)
  for (const id of ids) {
    expect(gasVolume(g.world, id)).toBeCloseTo(gasVolume(copy.world, id), 9)
    expect(liquidAt(g.world.space, id)).toBeCloseTo(liquidAt(copy.world.space, id), 9)
  }
  measureLab('M7.resume', {
    heat: actual.heat - expected.heat,
    liquid: liquidAt(g.world.space, at()) - liquidAt(copy.world.space, at()),
  })
}, 60000)

test('M2.3 M3.1 两种步长与倒序重放，静液面和绝压收敛，拆板唤醒后总量不变', () => {
  for (const rate of [30, 60])
    for (const reverse of [false, true]) {
      const g = lab(),
        s = g.world.space,
        ids = [at(), at(1), at(2)]
      build(g, [
        ...shell(at(), 3, 1, 1),
        { action: 'panel', cell: at(1), dir: 1, material: 'iron', fitting: 'wall' },
      ])
      const amounts = [500, 200, 50]
      for (const i of reverse ? [2, 1, 0] : [0, 1, 2]) {
        const id = ids[i]!,
          v = amounts[i]!
        injectLiquid(g, id, { water: v * 0.6, ch3oh: v * 0.4 }, 25, 12)
      }
      for (const id of ids) setAirStock(g, id, { n2: gasVolume(g.world, id) }, 25)
      const initial = spatialBalance(g, ids)
      const run = (seconds: number) => {
        for (let i = 0; i < rate * seconds; i++) stepLiquids(g, 1 / rate)
      }
      run(20)
      expect(liquidAt(s, at(2))).toBeCloseTo(50, 8)
      build(g, [{ action: 'remove', cell: at(1), dir: 1 }])
      run(30)
      const settled = ids.map((id) => liquidAt(s, id))
      run(5)
      for (const [i, id] of ids.entries()) {
        expect(Math.abs(liquidAt(s, id) - settled[i]!)).toBeLessThan(1)
        expect(Math.abs(liquidAt(s, id) - 250)).toBeLessThan(20)
        expect(Math.abs(readAir(g, id).pressure / P_ATM_BAR - 1)).toBeLessThan(0.01)
      }
      const end = spatialBalance(g, ids)
      for (const [k, n] of Object.entries(initial.moles)) expect(end.moles[k]).toBeCloseTo(n, 6)
      expect(end.heat).toBeCloseTo(initial.heat, 5)
      measureLab('M2.stable', {
        rate,
        reverse: Number(reverse),
        range: Math.max(...settled) - Math.min(...settled),
        pressure: readAir(g, at()).pressure,
      })
    }
}, 30000)
// No walls, ports, work or thermal bath in this control. Resolve only the
// internal contacts; never re-inject heat or reset the headspace after t=0.
test.each(LIQUID_KEYS)(
  'M7.2 %s 绝热封闭 600 秒，各相逐组分守恒',
  (key) => {
    const f = FLUIDS[key]!
    const id = at()
    const finalPressures: number[] = []
    for (const rate of [30, 60]) {
      const g = lab()
      build(g, shell(id, 1, 1, 1))
      const temp = f.solvent ? 10 : f.defaultTemp
      expect(injectLiquid(g, id, { [key]: 100 }, temp, 5)).toBe(100)
      const pressure = Math.max(P_ATM_BAR, (f.triplePBar ?? 0) * 1.5)
      const n2 = (900 * pressure * 298.15) / (P_ATM_BAR * (temp + 273.15))
      setAirStock(g, id, { n2 }, temp)
      const initial = spatialBalance(g, [id])
      const scale = Math.max(Math.abs(initial.heat), 1)
      let drift = 0,
        heat = 0
      for (let step = 1; step <= 600 * rate; step++) {
        phaseContact(g, id, 1 / rate)
        exchangeSolids(g, id, 1 / rate)
        dissolveSolids(g, id)
        if (step % rate !== 0) continue
        const s = g.world.space
        const filled = liquidAt(s, id) + depositAt(s, id)
        if (!(filled >= 0 && filled <= 1000 + 1e-7)) throw Error('体积越界 ' + key + ' ' + step)
        const current = spatialBalance(g, [id])
        heat = Math.max(heat, Math.abs(current.heat - initial.heat) / scale)
        for (const k of Object.keys({ ...initial.moles, ...current.moles })) {
          const before = initial.moles[k] ?? 0,
            now = current.moles[k] ?? 0
          if (!(now >= 0) || (!before && now)) throw Error('来源不符 ' + k + ' ' + step)
          drift = Math.max(drift, Math.abs(now - before) / Math.max(1e-15, before))
        }
      }
      const end = readAir(g, id)
      measureLab('M7.600-' + key, { rate, drift, heat, pressure: end.pressure })
      expect(heat).toBeLessThan(0.01)
      expect(drift).toBeLessThan(0.0001)
      expect(end.pressure).toBeGreaterThan(0)
      finalPressures.push(end.pressure)
    }
    expect(Math.abs(finalPressures[0]! / finalPressures[1]! - 1)).toBeLessThan(0.01)
  },
  60000,
)
