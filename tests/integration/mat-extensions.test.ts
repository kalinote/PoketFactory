import { expect, test } from 'vitest'
import { FLUIDS, SOLUTIONS } from '@/data/fluids'
import { solidName, fusionRules, vaporRules } from '@/data/phase'
import { SUBSTANCES } from '@/data/species'
import { readAir, setAirStock, emitGas } from '@/simulation/environment/air'
import { spatialBalance } from '@/simulation/fluid/balance'
import { salts, retainedVolume } from '@/simulation/fluid/solids'
import { injectLiquid } from '@/simulation/space/liquid'
import { dissolveSolids, dissolveGas } from '@/simulation/space/solutions'
import { describeDeposits } from '@/ui/inspector/deposits'
import { shell } from '@/world/space/edit'
import { checkpoint } from './experiment'
import { at, build, lab } from './z-helpers'

// The frozen runner adds each minimal record separately. The same tests
// run on the installed gas and solution catalog in an ordinary release.
const id = process.env.MAT_EXTENSION
const extra = id ? SUBSTANCES[id] : undefined
if (id && !extra) throw Error('试验物质未注册 ' + id)

test('D5 单相气体经环境口进入混气，读档后不生成不存在的液相', async () => {
  const key = extra?.gas?.key ?? 'n2'
  expect(FLUIDS[key]?.kind).toBe('gas')
  expect(vaporRules.has(key)).toBe(false)
  const g = lab()
  build(g, shell(at(), 1, 1, 1))
  setAirStock(g, at(), { ar: 20 }, 25)
  expect(emitGas(g, 14, 20, { [key]: 80 }, 80, 25)).toBe(80)
  for (const restored of await checkpoint(g)) {
    const sample = readAir(restored, at())
    expect(sample.amountSL).toBeCloseTo(100, 8)
    expect(sample.fractions[key]).toBeCloseTo(0.8, 8)
    expect(restored.world.space.liquids.size).toBe(0)
  }
})

test('D4 独立的新溶质可析晶和复溶，设备按占位计容，按质量提示补液', async () => {
  const key = extra?.dissolved?.precipitation ? extra.dissolved.key : 'feso4'
  const salt = salts.get(key)!
  const label = describeDeposits({ [key]: 2 })
  expect(label.text).toContain(solidName(key))
  expect(label.text).toContain('0.5 kg')
  expect(label.hint).toContain('补水')
  expect(retainedVolume({ [key]: 2 })).toBeCloseTo(0.2, 9)
  expect(fusionRules.has(key)).toBe(false)
  const g = lab()
  build(g, shell(at(), 1, 1, 1))
  injectLiquid(g, at(), { [key]: 6 }, 0, 5)
  const initial = spatialBalance(g, [at()])
  dissolveSolids(g, at())
  const solute = SOLUTIONS[key]!.solute ?? key
  const precipitate = g.world.space.deposits.get(at())!.amounts[key]!
  expect(precipitate * salt.kg).toBeCloseTo(1.5 - 5.4 * salt.solubility[0]![1], 7)
  expect(spatialBalance(g, [at()]).heat).toBeCloseTo(initial.heat, 5)
  for (const restored of await checkpoint(g)) {
    expect(spatialBalance(restored, [at()]).moles[solute]).toBeCloseTo(initial.moles[solute]!, 7)
    injectLiquid(restored, at(), { water: 10 }, 25, 5)
    dissolveSolids(restored, at())
    expect(restored.world.space.deposits.size).toBe(0)
    expect(spatialBalance(restored, [at()]).moles[solute]).toBeCloseTo(initial.moles[solute]!, 7)
  }
})

test('D4 新吸收关系从物性表发现，气液两端按同一物质结算', async () => {
  const key = extra?.dissolved?.absorption ? extra.dissolved.key : 'carbonated_water'
  const sol = SOLUTIONS[key]!
  const gas = sol.absorption!.gas
  const g = lab()
  build(g, shell(at(), 1, 1, 1))
  injectLiquid(g, at(), { [sol.solvent]: 100 }, 25, 5)
  setAirStock(g, at(), { [gas]: 900 }, 25)
  const before = spatialBalance(g, [at()])
  const layer = g.world.space.liquids.get(at())!.layers[0]!
  dissolveGas(g, at(), at(), layer, 1)
  const absorbed = g.world.space.liquids.get(at())!.layers[0]!.fluids[key]! * sol.absorption!.slPerL
  expect(absorbed).toBeGreaterThan(0)
  const substance = FLUIDS[gas]!.substance
  for (const restored of await checkpoint(g)) {
    const after = spatialBalance(restored, [at()])
    expect(after.moles[substance]).toBeCloseTo(before.moles[substance]!, 7)
    expect(after.heat).toBeCloseTo(before.heat, 5)
    expect(readAir(restored, at()).amountSL + absorbed).toBeCloseTo(900, 8)
  }
})
