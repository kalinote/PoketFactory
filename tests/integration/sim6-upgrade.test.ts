import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import { createBuilding } from '@/buildings/factory'
import { buildCastMaterial } from '@/simulation/chemistry/materials'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { stepSimulation } from '@/simulation/step'
import { BitReader } from '@/persistence/codec/bits'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { decodeEnvelope } from '@/persistence/codec/envelope'
import { encodeSaveString } from '@/persistence/codec/encode'
import { restoreJson } from '@/persistence/json/restore'
import { checkpoint, experiment } from './experiment'
// Both files were produced by the original encoders at 05ea1f1. Keep
// them fixed so a matching bug in both sides of v7 cannot hide a migration.
import oldCode from '../fixtures/sim6/factory.txt?raw'
import oldJSON from '../fixtures/sim6/factory.json?raw'

test.each(['PF', 'JSON'])('从 SIM-6 的 %s 载入七个旧设备位，继续生产后换格式再保存', async (format) => {
  const game = format === 'PF' ? createGame() : restoreJson(oldJSON)
  if (format === 'PF') {
    expect(new BitReader(await decodeEnvelope(oldCode)).readVarUint()).toBe(6)
    await decodeAndApplySaveString(game, oldCode)
  }
  recomputePowerGrid(game)
  const at = (x: number) => getBuildingAt(game, x, 20)
  expect(at(8)).toMatchObject({
    type: 'cell',
    ironConsFrac: 0.625,
    gasOutBuf: { h2: 100 },
    liqOutBuf: { feso4: 0.04 },
    splitProducts: true,
  })
  expect(at(10)).toMatchObject({ type: 'cell', pbRxnProg: 0.325, cellMode: 'discharge' })
  expect(at(12)).toMatchObject({ type: 'placeholder' })
  expect(at(14)).toMatchObject({ type: 'electrolyzer', waterInL: 1.35, pendingGas: { h2: 15.2 } })
  expect(at(16)).toMatchObject({
    type: 'pipe',
    fluids: { water: 2 },
    frozen: { water: 0.75 },
    held: { steam: 1.25 },
  })
  expect(at(18)).toMatchObject({
    type: 'tank',
    activeRuleId: 'iron_h2_reduction',
    progress: 0.25,
    fluids: { steam: 120, n2: 200 },
  })
  expect(at(20)).toMatchObject({ type: 'smelter', gasifyCoalRem: 0.5, gasesIn: { n2: 550 } })
  expect(game.world.media.size).toBeGreaterThan(0)
  for (let t = 0; t < 6; t++) stepSimulation(game, 1 / 30)
  const cell = at(8),
    battery = at(10),
    tank = at(18)
  if (cell?.type !== 'cell' || battery?.type !== 'cell' || tank?.type !== 'tank') throw new Error('设备丢失')
  expect(cell.ironConsFrac).toBeGreaterThan(0.625)
  expect(cell.genKW).toBeGreaterThan(0)
  expect(battery.pbRxnProg).toBeGreaterThan(0.325)
  expect(tank.progress).toBeGreaterThan(0.25)
  expect(new BitReader(await decodeEnvelope(await encodeSaveString(game))).readVarUint()).toBe(11)
  const restored = await checkpoint(game)
  for (const copy of [game, ...restored]) stepSimulation(copy, 1 / 30)
  for (const copy of restored) {
    const metal = getBuildingAt(copy, 8, 20),
      lead = getBuildingAt(copy, 10, 20),
      charge = getBuildingAt(copy, 18, 20)
    if (metal?.type !== 'cell' || lead?.type !== 'cell' || charge?.type !== 'tank')
      throw new Error('设备丢失')
    expect(metal.ironConsFrac).toBeCloseTo(cell.ironConsFrac, 5)
    expect(lead.pbRxnProg).toBeCloseTo(battery.pbRxnProg, 5)
    expect(charge.progress).toBeCloseTo(tank.progress, 5)
    expect(charge.fluids.n2).toBe(200)
    expect(getBuildingAt(copy, 12, 20)?.type).toBe('placeholder')
    expect(getBuildingAt(copy, 14, 20)).toMatchObject({ pendingGas: { h2: 15.2 } })
  }
})

test('堵塞中的固体产物、模内合金与待取铸件跨 JSON 和 PF 读档保持原样', async () => {
  const { g, x, y } = experiment()
  const tank = createBuilding('tank', 1)
  tank.outputQueue.push({ type: 'copper_ingot', temp: 480.128 })
  setBuildingAt(g, x, y, tank)
  const alloy = buildCastMaterial({ molten_iron: 1.2, molten_copper: 0.8 })
  const mould = createBuilding('caster', 1)
  Object.assign(mould, {
    inFluids: { molten_iron: 0.00325 },
    crafting: true,
    activeMat: alloy,
    castTemp: 1223.25,
    solidFraction: 0.723456,
    progress: 0.995678,
  })
  setBuildingAt(g, x + 1, y, mould)
  const finished = createBuilding('caster', 1)
  Object.assign(finished, { outputItem: 'gear', outputMat: alloy, outputTemp: 721.125 })
  setBuildingAt(g, x + 2, y, finished)
  for (const world of await checkpoint(g)) {
    expect(getBuildingAt(world, x, y)).toMatchObject({
      outputQueue: [{ type: 'copper_ingot', temp: 480.128 }],
    })
    expect(getBuildingAt(world, x + 1, y)).toMatchObject({
      inFluids: { molten_iron: 0.00325 },
      crafting: true,
      activeMat: { comp: alloy.comp },
      castTemp: 1223.25,
      solidFraction: 0.723456,
      progress: 0.995678,
    })
    expect(getBuildingAt(world, x + 2, y)).toMatchObject({
      outputItem: 'gear',
      outputMat: { comp: alloy.comp },
      outputTemp: 721.125,
    })
  }
})
