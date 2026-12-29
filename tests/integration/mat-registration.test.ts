import { readFileSync, writeFileSync } from 'node:fs'
import { stepHydraulics } from '@/simulation/hydraulics/solve'
import { row } from './hyd-helpers'
import { drySite } from '../../scripts/metric-sites'
import { addLiquid } from '@/simulation/space/matter'
import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { setPortFilterList, getPortFilterList } from '@/buildings/ports'
import { compileFluids, FLUIDS, GAS_KEYS, LIQUID_KEYS, SOLUTIONS } from '@/data/fluids'
import { fusionRules, liquidRules } from '@/data/phase'
import { SUBSTANCES, resolveSubstanceId } from '@/data/substances'
import { restoreJson } from '@/persistence/json/restore'
import { serializeGame } from '@/persistence/json/serialize'
import { encodeSaveString } from '@/persistence/codec/encode'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { readAir, setAirStock, emitGas } from '@/simulation/environment/air'
import { molesPerUnit, spatialBalance } from '@/simulation/fluid/balance'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import { exchangePhases } from '@/simulation/fluid/phaseChange'
import { pumpWater } from '@/simulation/fluid/pump'
import { exchangeSolids } from '@/simulation/space/fusion'
import { injectLiquid, stepLiquids, surface } from '@/simulation/space/liquid'
import { phaseContact } from '@/simulation/space/phase'
import { drainAt, stepPorts } from '@/simulation/space/ports'
import { shell } from '@/world/space/edit'
import { buildingAt, liquidAt } from '@/world/space/geometry'
import { at, build, lab, place } from './z-helpers'

// The runner supplies an ID picked after the code, tests and both UIs are
// frozen. This file imports the real catalog, not a test double.
const trial = process.env.MAT_TRIAL
  ? (JSON.parse(process.env.MAT_TRIAL) as {
      liquid: string
      gas?: string
      id: string
      name: string
    })
  : { id: 'ch3oh', liquid: 'ch3oh', gas: 'ch3oh_vapor', name: '甲醇' }

test('D1–D5 实际物质库、送液链路、相界、管口筛选、跨版本持久化', async () => {
  const { liquid: key, gas, id } = trial
  const def = FLUIDS[key]!
  const pair = liquidRules.get(key)
  const melt = fusionRules.get(key)!
  expect(def.name).toContain(trial.name)
  expect(LIQUID_KEYS).toContain(key)
  expect(resolveSubstanceId(key)).toBe(id)
  expect(melt.id).toBe(id)
  expect(pair?.gas).toBe(gas)
  if (gas) expect(GAS_KEYS).toContain(gas)
  // The randomly named registry trial also goes through the physical
  // liquid socket. No test-only substance table in the hydraulic solver.
  const rig = row(0, 0)
  addLiquid(rig.s, at(), { [key]: 1200 }, 25)
  stepHydraulics(rig.g, 1 / 30)
  expect(rig.a.fluids[key]).toBeGreaterThan(0)
  expect(rig.a.fluids[key]! + liquidAt(rig.s, at())).toBeCloseTo(1200, 7)
  const g = lab(),
    cell = at(),
    upper = at(0, 0, 1)
  build(g, [...shell(cell, 1, 1, 2), { action: 'panel', cell, dir: 1, fitting: 'pipe', material: 'iron' }])
  expect(injectLiquid(g, upper, { [key]: 40 }, 25, 5)).toBe(40)
  for (let i = 0; i < 180; i++) stepLiquids(g, 1 / 30)
  expect(liquidAt(g.world.space, cell)).toBeCloseTo(40, 8)
  const head = surface(g, cell).column / 0.04
  const motor = place(g, 0, 0, 0, 'pump'),
    pipe = place(g, 1, 0, 0, 'pipe')
  if (motor.type !== 'pump' || pipe.type !== 'pipe') throw Error('安装失败')
  motor.powered = true
  motor.powerRatio = 1
  for (let i = 0; i < 120; i++) pumpWater(g, 1 / 30)
  expect(pipe.fluids[key]).toBeCloseTo(40, 7)
  expect(drainAt(g, at(1))).toContain(trial.name)
  expect(g.world.space.liquids.get(at(1))!.layers[0]!.fluids[key]).toBeCloseTo(40, 7)
  const tank = createBuilding('tank', 0)
  setPortFilterList(tank, 1, [key])
  expect(getPortFilterList(tank, 1)).toEqual([key])
  const bench = lab()
  build(bench, [
    ...shell(cell, 2, 1, 1),
    { action: 'panel', cell, dir: 1, fitting: 'pipe', material: 'iron', opening: 0.02 },
  ])
  const source = place(bench, 0, 0, 0, 'pipe'),
    recv = place(bench, 1, 0, 0, 'pipe')
  if (source.type !== 'pipe' || recv.type !== 'pipe') throw Error()
  mixFluidMapInto(source, { [key]: 90 }, 90, 25)
  source.pressure = 0.03
  for (let i = 0; i < 900; i++) stepPorts(bench, 1 / 30)
  expect(recv.volL).toBeGreaterThan(0)
  expect(recv.volL + source.volL).toBeCloseTo(90, 7)
  const mix = lab()
  build(mix, shell(cell, 1, 1, 1))
  injectLiquid(mix, cell, { [key]: 200, water: 300 }, 25, 4)
  const layers = mix.world.space.liquids.get(cell)!.layers.length
  let firstFraction = 0
  if (gas && def.miscible === FLUIDS.water.miscible) {
    const binary = lab()
    build(binary, shell(cell, 1, 1, 1))
    const feed = { water: 7 / molesPerUnit('water'), [key]: 3 / molesPerUnit(key) }
    injectLiquid(binary, cell, feed, 90, 5)
    setAirStock(binary, cell, { n2: 820 }, 90)
    phaseContact(binary, cell, 1 / 30)
    const air = readAir(binary, cell)
    const vapor = (air.fractions[gas] ?? 0) * molesPerUnit(gas)
    const solvent = (air.fractions.steam ?? 0) * molesPerUnit('steam')
    expect(solvent + vapor).toBeGreaterThan(0)
    firstFraction = vapor / (solvent + vapor)
  }
  let vaporL = 0,
    spatialVaporL = 0
  if (pair) {
    const t = pair.reference + 1
    // A fixed amount of sensible heat, well below the rate and volume caps.
    mixFluidMapInto(tank, { [key]: 2 }, 2, t)
    exchangePhases(tank, 1, 100)
    vaporL = (tank.fluids[pair.gas] ?? 0) / pair.slPerL
    expect(vaporL).toBeGreaterThan(0)
    expect(tank.temp).toBeCloseTo(pair.reference, 4)
    const hot = lab()
    build(hot, shell(cell, 1, 1, 1))
    injectLiquid(hot, cell, { [key]: 2 }, t, 4)
    setAirStock(hot, cell, { n2: 750 }, t)
    phaseContact(hot, cell, 1)
    const air = readAir(hot, cell)
    spatialVaporL = (air.amountSL * (air.fractions[pair.gas] ?? 0)) / pair.slPerL
    expect(spatialVaporL).toBeGreaterThan(0)
    expect(liquidAt(hot.world.space, cell) + spatialVaporL).toBeCloseTo(2, 7)
  }
  const cast = lab()
  build(cast, shell(cell, 1, 1, 1))
  injectLiquid(cast, cell, { [key]: 4 }, melt.meltC - 2, 5)
  if (gas) expect(emitGas(cast, 14, 20, { [gas]: 1 }, 1, 25)).toBe(1)
  const initial = spatialBalance(cast, [cell])
  exchangeSolids(cast, cell, 1)
  const bed = cast.world.space.deposits.get(cell)!
  expect(bed.amounts[key]).toBeGreaterThan(0)
  expect(liquidAt(cast.world.space, cell)).toBeGreaterThan(0)
  expect(spatialBalance(cast, [cell]).heat).toBeCloseTo(initial.heat, 6)
  const save = await encodeSaveString(cast)
  let restored = lab()
  for (let i = 0; i < 10; i++) {
    await decodeAndApplySaveString(restored, i ? await encodeSaveString(restored) : save)
    restored = restoreJson(JSON.stringify(serializeGame(restored)))
    const now = spatialBalance(restored, [cell])
    expect(now.moles[id]).toBeCloseTo(initial.moles[id]!, 8)
    expect(now.heat).toBeCloseTo(initial.heat, 6)
  }
  if (process.env.MAT_LOAD) {
    const code = readFileSync(process.env.MAT_LOAD, 'utf8')
    if (process.env.MAT_MISSING) {
      const absent = lab()
      await decodeAndApplySaveString(absent, code)
      expect(buildingAt(absent.world, cell)?.type).toBe('placeholder')
      expect(liquidAt(absent.world.space, cell)).toBe(0)
      expect(absent.world.space.deposits.size).toBe(0)
      const next = restoreJson(JSON.stringify(serializeGame(absent)))
      expect(buildingAt(next.world, cell)?.missing).toEqual(buildingAt(absent.world, cell)?.missing)
    } else {
      await decodeAndApplySaveString(restored, code)
      expect(spatialBalance(restored, [cell]).moles[id]).toBeCloseTo(initial.moles[id]!, 8)
    }
  }
  for (let i = 0; i < 10 && restored.world.space.deposits.size; i++) {
    restored.world.space.deposits.get(cell)!.temp = melt.meltC + 200
    exchangeSolids(restored, cell, 1)
  }
  expect(liquidAt(restored.world.space, cell)).toBeCloseTo(4, 6)
  if (!gas) {
    phaseContact(restored, cell, 1)
    expect(restored.world.space.materials.vaporized).toEqual({})
  }
  if (process.env.MAT_REPORT) {
    writeFileSync(
      process.env.MAT_REPORT,
      JSON.stringify(
        {
          record: SUBSTANCES[id],
          head,
          delivered: recv.volL,
          vaporL,
          spatialVaporL,
          layers,
          frozen: bed.amounts[key],
          firstFraction,
        },
        null,
        2,
      ),
    )
    writeFileSync(process.env.MAT_REPORT + '.pf', save)
  }
})

test('D2 空的单层储罐只挂新物质筛选器，也能跨 PF 恢复', async () => {
  const g = lab()
  const b = place(g, 0, 0, 0, 'tank')
  if (b.type !== 'tank') throw Error('缺少设备')
  setPortFilterList(b, 1, [trial.liquid])
  g.world.space.enabled = false
  const next = lab()
  await decodeAndApplySaveString(next, await encodeSaveString(g))
  const target = buildingAt(next.world, at())
  if (target?.type !== 'tank') throw Error('缺少已恢复设备')
  expect(getPortFilterList(target, 1)).toEqual([trial.liquid])
  expect(next.world.space.enabled).toBe(false)
})

test('D5 错误配置在建图前拒绝，不产生默认物质', () => {
  const pure = SUBSTANCES.ch3oh
  const check = (entries: Partial<typeof pure>) => () =>
    compileFluids({ invalid: { ...pure, ...entries } }, {})
  expect(check({ density: { ...pure.density, liquid: 0 } })).toThrow(/invalid.*density.liquid.*g\/cm/)
  expect(check({ color: { ...pure.color, solid: 'none' } })).toThrow(/invalid.*color.solid/)
  expect(check({ gas: { ...pure.gas!, defaultTemp: 4100 } })).toThrow(/invalid.*gas.defaultTemp/)
  expect(check({ miscible: ' ' })).toThrow(/invalid.*miscible/)
  expect(check({ viscosity: NaN })).toThrow(/invalid.*viscosity/)
  expect(check({ liquidConductivity: undefined })).toThrow(/invalid.*liquidConductivity/)
  expect(check({ molarMass: Infinity })).toThrow(/invalid.*molarMass/)
  expect(check({ dHvap: -10 })).toThrow(/invalid.*dHvap/)
  expect(check({ dHvap: 0 })).toThrow(/invalid.*dHvap/)
  expect(check({ dHfus: -10 })).toThrow(/invalid.*dHfus/)
  expect(check({ critical: { tempC: 2, bar: 25 } })).toThrow(/临界点/)
  expect(() => compileFluids({ a: pure, b: pure }, {})).toThrow(/冲突/)
  expect(() => compileFluids(SUBSTANCES, { ice: SOLUTIONS.feso4! })).toThrow(/别名冲突/)
  expect(() =>
    compileFluids(SUBSTANCES, {
      wrong: { ...SOLUTIONS.carbonated_water!, solute: 'ch3oh' },
    }),
  ).toThrow(/absorption.gas/)
  expect(() =>
    compileFluids(SUBSTANCES, {
      wrong: { ...SOLUTIONS.feso4!, density: NaN },
    }),
  ).toThrow(/density/)
  expect(
    compileFluids(SUBSTANCES, {
      short: { ...SOLUTIONS.feso4!, color: '#6c0' },
    }).fluids.short?.color,
  ).toBe('#66cc00')
  expect(() => compileFluids(SUBSTANCES, { ...SOLUTIONS, duplicate: SOLUTIONS.carbonated_water! })).toThrow(
    /冲突/,
  )
  expect(() =>
    compileFluids(SUBSTANCES, {
      bad: {
        ...SOLUTIONS.feso4!,
        precipitation: {
          ...SOLUTIONS.feso4!.precipitation!,
          solubility: [
            [25, 0.12],
            [21, 0.2],
          ],
        },
      },
    }),
  ).toThrow(/溶解度/)
})
test.each(['微量残液', '混合液'])('M7.2 单层厂反复导出不舍去%s的组分和热状态', async (kind) => {
  let g = lab()
  const tank = place(g, 0, 0, 0, 'tank')
  if (tank.type !== 'tank') throw Error('缺少设备')
  tank.fluids = kind === '微量残液' ? { water: 1.35e-7 } : { ch3oh: 1.123456789, water: 2.7654321 }
  tank.temp = 43.987654321
  g.world.space.enabled = false
  for (let i = 0; i < 10; i++) {
    const next = lab()
    await decodeAndApplySaveString(next, await encodeSaveString(g))
    expect(buildingAt(next.world, at())).toMatchObject({ fluids: tank.fluids, temp: tank.temp })
    g = next
  }
})

test.each([true, false])('A5 新登记液体的首步流量独立于干落差 · 河道优化 %s', (channels) => {
  const { liquid: key } = trial
  const rate = (drop: number, tail: number) => {
    const g = drySite(),
      s = g.world.space
    if (!channels) delete s.hydrology
    const donor = at(0, 0, -1)
    const dst = Array.from({ length: drop }, (_, i) => at(1, 0, -1 - i))
    build(
      g,
      [donor, ...dst].map((cell) => ({ action: 'dig', cell })),
    )
    addLiquid(s, donor, { [key]: 337.5 }, 25)
    if (tail) addLiquid(s, dst[0]!, { [key]: tail }, 25)
    expect(surface(g, donor).column).toBeCloseTo(0.15 * 0.0981 * FLUIDS[key]!.density, 8)
    stepLiquids(g, 1 / 30)
    const moved = 337.5 - liquidAt(s, donor)
    expect(dst.reduce((n, id) => n + liquidAt(s, id), 0)).toBeCloseTo(moved + tail, 6)
    return moved * 30
  }
  const reference = rate(1, 0)
  expect(reference).toBeGreaterThan(0)
  for (const drop of [2, 4, 8]) expect(rate(drop, 0)).toBeCloseTo(reference, 5)
  expect(rate(1, 300)).toBeLessThan(reference)
})
