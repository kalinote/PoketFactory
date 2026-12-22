import { expect, test } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { buildCastMaterial } from '@/simulation/chemistry/materials'
import { normalizeComp } from '@/simulation/chemistry/substances'
import { tryRemeltComposedSolids } from '@/simulation/chemistry/remelt'
import { stepCaster } from '@/simulation/production/caster'
import { phaseContact, fusionCharge } from '@/simulation/thermal/fusion'
import { beginThermalStep } from '@/simulation/thermal/process'
import { liquidRules } from '@/data/phase'
import { experiment, checkpoint } from './experiment'

test('凝固时向外壁放热，反向加热先熔化，越过相界后才改变温度', () => {
  const cool = phaseContact(0, 84, 0, 0, 1000, -10, 100, 25, 1)
  expect(cool.temp).toBe(0)
  expect(cool.fraction).toBeGreaterThan(0)
  expect(cool.fraction).toBeLessThan(1)
  expect(cool.heat).toBeCloseTo((cool.wallTemp + 10) * 100)
  const warm = phaseContact(cool.temp, 84, cool.fraction, 0, 1000, 10, 100, 25, 1)
  expect(warm.fraction).toBeCloseTo(0)
  expect(warm.heat).toBeCloseTo(-cool.heat)
  const over = phaseContact(20, 100, 0.4, 0, 1000, 20, 100, 0, 1)
  expect(over.fraction).toBe(0)
  expect(over.temp).toBe(16)
  expect(over.heat).toBe(-400)
  expect(phaseContact(5, 100, 0, 0, 1000, -20, 100, 0, 1).heat).toBe(0)
})

test('模腔未凝固时不脱模，供冷、存读档、加热、重新供冷不重复出件', async () => {
  const { g, x, y } = experiment()
  const cast = createBuilding('caster', 1)
  Object.assign(cast, {
    powered: true,
    powerRatio: 1,
    crafting: true,
    progress: 1,
    activeMat: buildCastMaterial({ water: 2 }),
    castTemp: 0,
    temp: -25,
  })
  setBuildingAt(g, x, y, cast)
  stepCaster(g, x, y, cast, 0.2)
  expect(cast.outputItem).toBeNull()
  expect(cast.solidFraction).toBeGreaterThan(0)
  expect(cast.solidFraction).toBeLessThan(1)
  expect(cast.temp).toBeGreaterThan(-20)
  expect(cast.castTemp).toBeCloseTo(0)
  const partial = cast.solidFraction!
  for (const state of [g, ...(await checkpoint(g))]) {
    const b = getBuildingAt(state, x, y)
    if (b?.type !== 'caster') throw new Error('铸造机丢失')
    expect(b.solidFraction).toBeCloseTo(partial, 5)
    b.powered = true
    b.powerRatio = 1
    b.temp = 30
    stepCaster(state, x, y, b, 0.2)
    expect(b.solidFraction).toBeLessThan(partial)
    expect(b.outputItem).toBeNull()
    for (let i = 0; i < 20; i++) {
      b.temp = -25
      stepCaster(state, x, y, b, 0.2)
    }
    expect(b.outputItem).toBe('gear')
    expect(b.outputMat?.comp).toEqual({ h2o: 1 })
    expect(b.crafting).toBe(false)
    expect(b.activeMat).toBeNull()
    expect(b.outputTemp).toBeLessThanOrEqual(0.00001)
  }
})

test('合金体积占比换算至存档精度后仍合计 100%，多种相变热加和不受枚举顺序影响', () => {
  const mix = { molten_copper: 0.999, molten_iron: 0.999, molten_lead: 0.002 }
  const pct = normalizeComp(mix)
  expect(normalizeComp({ pb: 0.002, fe: 0.999, cu: 0.999 })).toEqual(pct)
  expect(normalizeComp(pct)).toEqual(pct)
  expect(Object.values(pct).reduce((sum, f) => sum + f, 0)).toBeCloseTo(1, 10)
  const charge = fusionCharge(pct, 2)!
  expect(charge.parts.reduce((n, p) => n + p.volume, 0)).toBeCloseTo(2, 10)
  expect(charge.heat).toBeCloseTo(
    liquidRules.get('molten_iron')!.fusion + liquidRules.get('molten_copper')!.fusion,
  )
  expect(fusionCharge({ n2: 1 }, 2)).toBeNull()
})

test('回炉先检查全部液相接收空间，空间不足时保留整件和热量', () => {
  const b = createBuilding('smelter', 1)
  b.chamberTemp = 2600
  b.solids = [{ type: 'gear', temp: 25, mat: buildCastMaterial({ fe: 1, cu: 1 }) }]
  b.liqOutBuf = { molten_iron: 9 }
  beginThermalStep(b, 500)
  const run = () => tryRemeltComposedSolids(b, b.liqOutBuf, b.chamberTemp, 1)
  expect(run()).toBe(false)
  expect(b.solids).toHaveLength(1)
  expect(b.liqOutBuf).toEqual({ molten_iron: 9 })
  expect(b.thermal?.limit).toBe('output')
  expect(b.chamberTemp).toBe(2600)
  b.liqOutBuf.molten_iron = 8
  beginThermalStep(b, 500)
  expect(run()).toBe(true)
  expect(b.solids).toHaveLength(0)
  expect(b.liqOutBuf).toEqual({ molten_iron: 9, molten_copper: 1 })
  expect((2600 - b.chamberTemp) * 500).toBeCloseTo(fusionCharge({ fe: 0.5, cu: 0.5 }, 2)!.heat)
  expect(run()).toBe(false)
})
