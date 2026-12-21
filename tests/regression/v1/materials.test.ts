import { clearArea, placed } from './setup'

import { game } from '@/app/session'
import { createBuilding } from '@/buildings/factory'
import { cToK } from '@/data/substances'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { SAVE_VERSION as GAME_VERSION, SAVE_KEY } from '@/persistence/version'
import { getCurrentStageSpec, recordStageSolidDelivery } from '@/progression/stages'
import { buildCastMaterial } from '@/simulation/chemistry/materials'
import { getSubstancePhase } from '@/simulation/chemistry/substances'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { stepSimulation } from '@/simulation/step'
import { getObstacle, isHub, setBuildingAt } from '@/world/grid'
import assert from 'node:assert'
import { test } from 'vitest'

test('1. 合金齿轮', () => {
  // 1. v38 regression: alloy gear flag
  const alloyMat = buildCastMaterial({ molten_iron: 1.5, molten_copper: 1.5 })
  assert.strictEqual(alloyMat.isAlloy, true, 'v38: buildCastMaterial marks alloy')
})

test('24. 统一物性与合金存档', async () => {
  // ===== Suite 24: v1 Unified Substance Engine, Real-Time Phase, Arbitrary Material Casting & compPalette Save String =====
  assert.strictEqual(GAME_VERSION, 1, 'Suite 24a: GAME_VERSION reset cleanly to v1')
  assert.strictEqual(SAVE_KEY, 'pocket_factory_v1', 'Suite 24a: SAVE_KEY reset cleanly to pocket_factory_v1')

  // 24b. Real-time Kelvin phase checks across metals, water, and SO2 (no static solid/liquid/gas lock)
  assert.strictEqual(getSubstancePhase('fe', cToK(25), 1.01325), 'solid', 'Suite 24b: Fe at 25°C is solid')
  assert.strictEqual(
    getSubstancePhase('fe', cToK(1600), 1.01325),
    'liquid',
    'Suite 24b: Fe at 1600°C is liquid',
  )
  assert.strictEqual(getSubstancePhase('fe', cToK(3000), 1.01325), 'gas', 'Suite 24b: Fe at 3000°C is gas')
  assert.strictEqual(getSubstancePhase('h2o', cToK(-5), 1.01325), 'solid', 'Suite 24b: H2O at -5°C is solid')
  assert.strictEqual(
    getSubstancePhase('h2o', cToK(25), 1.01325),
    'liquid',
    'Suite 24b: H2O at 25°C is liquid',
  )
  assert.strictEqual(getSubstancePhase('h2o', cToK(120), 1.01325), 'gas', 'Suite 24b: H2O at 120°C is gas')
  assert.strictEqual(getSubstancePhase('so2', cToK(25), 1.01325), 'gas', 'Suite 24b: SO2 at 25°C is gas')
  assert.strictEqual(
    getSubstancePhase('so2', cToK(-20), 1.01325),
    'liquid',
    'Suite 24b: SO2 at -20°C is liquid',
  )
  assert.strictEqual(
    getSubstancePhase('so2', cToK(-80), 1.01325),
    'solid',
    'Suite 24b: SO2 at -80°C is solid',
  )

  // 24c. Arbitrary unconfigured material casting: SO2 gear ("二氧化硫齿轮")
  const so2GearMat = buildCastMaterial({ so2: 1 }, 'gear')
  assert.strictEqual(
    so2GearMat.fullName,
    '二氧化硫齿轮',
    `Suite 24c: Unconfigured SO2 gear auto-named via template (got ${so2GearMat.fullName})`,
  )
  assert.ok(
    so2GearMat.meltC <= -70 && so2GearMat.meltC >= -75,
    `Suite 24c: SO2 gear meltC ~ -73°C (got ${so2GearMat.meltC}°C)`,
  )
  assert.ok(so2GearMat.tags.includes('cryogenic'), 'Suite 24c: SO2 gear auto-derives cryogenic tag')

  // End-to-end caster test: cooled SO2 pipe feeds caster -> solidifies into 二氧化硫齿轮 on output belt!
  let y24 = 4
  for (let ty = 4; ty < 42; ty++) {
    let ok = true
    for (let tx = 4; tx <= 10; tx++) {
      if (
        getObstacle(game, tx, ty) ||
        isHub(game, tx, ty) ||
        getObstacle(game, tx, ty + 2) ||
        isHub(game, tx, ty + 2)
      ) {
        ok = false
        break
      }
    }
    if (ok) {
      y24 = ty
      break
    }
  }
  clearArea(4, y24, 8, 4)
  const pSo2 = createBuilding('insulated_pipe', 0)
  pSo2.fluids = { so2: 600 }
  pSo2.temp = -25
  syncLegacyFluidFields(pSo2)
  const caSo2 = createBuilding('caster', 1) // outputs East to (6, y24)
  caSo2.temp = -90
  caSo2.powered = true
  caSo2.powerRatio = 1
  const bOutSo2 = createBuilding('belt', 1)
  setBuildingAt(game, 4, y24, pSo2)
  setBuildingAt(game, 5, y24, caSo2)
  setBuildingAt(game, 6, y24, bOutSo2)
  for (let i = 0; i < 60; i++) {
    caSo2.temp = -90 // maintain cryogenic cooling
    stepSimulation(game, 0.2)
    if (bOutSo2.item) break
  }
  assert.ok(
    bOutSo2.item && bOutSo2.item.mat && bOutSo2.item.mat.fullName === '二氧化硫齿轮',
    `Suite 24c: Caster produces 二氧化硫齿轮 from cooled SO2 (got ${bOutSo2.item?.mat?.fullName})`,
  )

  // 24d. Generic attribute-predicate mission matching (Stage 4 uses entity_match, not solid_alloy/solid_ice)
  game.progress.stageIndex = 3
  game.progress.stageProg = {} // Stage 4
  const st4 = getCurrentStageSpec(game)
  assert.ok(
    st4.goals.every((g) => !['solid_alloy', 'solid_ice'].includes(g.kind)),
    'Suite 24d: Stage 4 has zero hardcoded solid_alloy/solid_ice goals',
  )
  assert.ok(
    st4.goals.some((g) => g.kind === 'entity_match' && g.form === 'gear'),
    'Suite 24d: Stage 4 uses generic entity_match gear goals',
  )
  // Delivering SO2 gear satisfies "any gear" but NOT "high-strength refractory gear"
  recordStageSolidDelivery(game, 'gear', so2GearMat)
  assert.strictEqual(
    game.progress.stageProg.s4_cast,
    1,
    'Suite 24d: SO2 gear counts toward non-alloy casting goal',
  )
  assert.ok(!game.progress.stageProg.s4_alloy, 'Suite 24d: SO2 gear does NOT satisfy alloy goal')
  // Pure iron counts only toward non-alloy castings
  const feGearMat = buildCastMaterial({ fe: 1 }, 'gear')
  recordStageSolidDelivery(game, 'gear', feGearMat)
  assert.strictEqual(
    game.progress.stageProg.s4_cast,
    2,
    'Suite 24d: Fe gear counts toward non-alloy casting goal',
  )
  assert.ok(!game.progress.stageProg.s4_alloy, 'Suite 24d: Pure iron cannot satisfy the alloy goal')
  recordStageSolidDelivery(game, 'gear', buildCastMaterial({ fe: 0.6, cu: 0.4 }, 'gear'))
  assert.strictEqual(game.progress.stageProg.s4_alloy, 1)
  assert.strictEqual(game.progress.stageProg.s4_cast, 2)

  // 24e. Full v1 binary save string round-trip with compPalette deduplication
  const hxSave = createBuilding('heat_exchanger', 0)
  hxSave.temp = -15
  hxSave.closedMask = 1 << 2
  hxSave.fluidClosedMask = 1 << 0
  hxSave.fluids = { o2: 240 }
  syncLegacyFluidFields(hxSave)
  const ikSave = createBuilding('intake', 1)
  ikSave.blowMode = 'env'
  ikSave.targetRpm = 3450
  ikSave.speedMult = 3450 / 1200
  const vlvSave = createBuilding('valve', 1)
  vlvSave.open = true
  vlvSave.flowRate = 0.37
  const bAlloy = createBuilding('belt', 1)
  bAlloy.item = {
    type: 'gear',
    temp: 85,
    mat: buildCastMaterial({ fe: 0.6, cu: 0.4 }, 'gear'),
    progress: 0.5,
    fromDir: 3,
    moved: false,
  }
  setBuildingAt(game, 4, y24 + 2, hxSave)
  setBuildingAt(game, 5, y24 + 2, ikSave)
  setBuildingAt(game, 6, y24 + 2, vlvSave)
  setBuildingAt(game, 7, y24 + 2, bAlloy)

  const saveCode = await encodeSaveString(game)
  assert.ok(
    saveCode.startsWith('PF') && saveCode.length < 3000,
    `Suite 24e: v1 save string is compact (${saveCode.length} chars)`,
  )
  const meta = await decodeAndApplySaveString(game, saveCode)
  assert.strictEqual(meta.version, 1, 'Suite 24e: Decoded save string reports version 1')
  assert.strictEqual(
    placed('belt', 6, y24).item?.mat?.fullName,
    '二氧化硫齿轮',
    'Suite 24e: 二氧化硫齿轮 survives v1 compPalette save/load losslessly',
  )
  assert.strictEqual(
    placed('belt', 7, y24 + 2).item?.mat?.fullName,
    '铁铜合金齿轮',
    'Suite 24e: 铁铜合金齿轮 survives v1 compPalette save/load losslessly',
  )
  assert.strictEqual(
    placed('belt', 7, y24 + 2).item?.mat?.strength,
    buildCastMaterial({ fe: 0.6, cu: 0.4 }, 'gear').strength,
    'Suite 24e: Alloy strength & override bonus preserved',
  )
  assert.strictEqual(
    placed('heat_exchanger', 4, y24 + 2).fluidClosedMask,
    1 << 0,
    'Suite 24e: HX fluidClosedMask preserved in binary save string',
  )
  assert.strictEqual(
    placed('heat_exchanger', 4, y24 + 2).closedMask,
    1 << 2,
    'Suite 24e: HX closedMask preserved in binary save string',
  )
  assert.strictEqual(
    placed('intake', 5, y24 + 2).targetRpm,
    3450,
    'Suite 24e: Intake targetRpm preserved in binary save string',
  )
  assert.ok(
    Math.abs(placed('valve', 6, y24 + 2).flowRate - 0.37) < 0.015,
    'Suite 24e: Valve 37% flowRate preserved in binary save string',
  )
})
