import { clearArea, placed } from './setup'

import { game } from '@/app/session'
import { createLegacyBuilding as createBuilding } from '@/buildings/factory'
import { getPortFilterList, setPortFilterList } from '@/buildings/ports'
import { requiredAt } from '@/core/collections'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { loadGame, saveGame } from '@/persistence/local'
import { SAVE_KEY } from '@/persistence/version'
import { stepSimulation } from '@/simulation/step'
import { setBuildingAt } from '@/world/grid'
import assert from 'node:assert'
import { test } from 'vitest'
import { store } from '../dom'

function restoreLegacyFilters() {
  store[SAVE_KEY] = JSON.stringify({
    mapSeed: 'F-2026',
    coins: 100,
    orderIndex: 0,
    orderProgress: 0,
    buildings: [
      {
        x: 10,
        y: 10,
        t: 'smelter',
        d: 0,
        sm: { so: 0, go: 1, fi: -1, cm: 0, sf: 'copper_ingot', gf: 'so2', ct: 25 },
      },
      {
        x: 11,
        y: 10,
        t: 'chamber_ext',
        d: 0,
        ce: { mr: 'port', so: 2, go: 3, fi: -1, cm: 0, sf: 'feo', gf: 'steam' },
      },
    ],
  })
  assert.ok(loadGame(game))
  // Clear both smelter filters and both chamber_ext filters to "全部放行"
  setPortFilterList(placed('smelter', 10, 10), 0, [])
  setPortFilterList(placed('smelter', 10, 10), 1, [])
  setPortFilterList(placed('chamber_ext', 11, 10), 2, [])
  setPortFilterList(placed('chamber_ext', 11, 10), 3, [])
}
test('9. 旧过滤器迁移', () => {
  // 9. v41 Fix P1-B: Legacy v39 localStorage JSON migrates sf/gf -> portFilters
  store[SAVE_KEY] = JSON.stringify({
    mapSeed: 'F-2026',
    coins: 100,
    orderIndex: 0,
    orderProgress: 0,
    buildings: [
      {
        x: 10,
        y: 10,
        t: 'smelter',
        d: 0,
        sm: { so: 0, go: 1, fi: -1, cm: 0, sf: 'copper_ingot', gf: 'so2', ct: 25 },
      },
      {
        x: 11,
        y: 10,
        t: 'chamber_ext',
        d: 0,
        ce: { mr: 'port', so: 2, go: 3, fi: -1, cm: 0, sf: 'feo', gf: 'steam' },
      },
    ],
  })
  assert.ok(loadGame(game))
  assert.deepStrictEqual(
    getPortFilterList(placed('smelter', 10, 10), 0),
    ['copper_ingot'],
    'P1-B: v39 smelter solidFilter migrated to portFilters[0]',
  )
  assert.deepStrictEqual(
    getPortFilterList(placed('smelter', 10, 10), 1),
    ['so2'],
    'P1-B: v39 smelter gasFilter migrated to portFilters[1]',
  )
  assert.deepStrictEqual(
    getPortFilterList(placed('chamber_ext', 11, 10), 2),
    ['feo'],
    'P1-B: v39 chamber_ext solidFilter migrated to portFilters[2]',
  )
  assert.deepStrictEqual(
    getPortFilterList(placed('chamber_ext', 11, 10), 3),
    ['steam'],
    'P1-B: v39 chamber_ext gasFilter migrated to portFilters[3]',
  )
})

test('10. 五类设备白名单', () => {
  // 10. v42 Fix #1: Tank whitelist enforced on regulator, turbine, hydro_turbine, gas_sep, steam_trap
  clearArea(2, 2, 16, 8)

  // 10a. HP Tank (O2-only E port, high pressure) -> regulator (dir=1, pulls from W)
  const tkReg = createBuilding('hp_tank', 0)
  tkReg.closedMask = 15 ^ (1 << 1) // only E open
  tkReg.topPortMask = 1 << 1
  setPortFilterList(tkReg, 1, ['o2'])
  tkReg.fluids = { h2: 4000, o2: 4000 }
  tkReg.pressure = 5
  const reg = createBuilding('regulator', 1) // dir=1 (E), pulls from W
  const pRegOut = createBuilding('pipe', 0)
  setBuildingAt(game, 2, 2, tkReg)
  setBuildingAt(game, 3, 2, reg)
  setBuildingAt(game, 4, 2, pRegOut)

  // 10b. Tank (O2-only E port, hot/pressurized) -> gas turbine (dir=1, pulls from W)
  const tkTurb = createBuilding('tank', 0)
  tkTurb.closedMask = 15 ^ (1 << 1)
  tkTurb.topPortMask = 1 << 1
  setPortFilterList(tkTurb, 1, ['o2'])
  tkTurb.fluids = { h2: 2000, o2: 2000, steam: 2000 }
  tkTurb.temp = 220
  tkTurb.pressure = 3
  const turb = createBuilding('turbine', 1)
  setBuildingAt(game, 2, 4, tkTurb)
  setBuildingAt(game, 3, 4, turb)

  // 10c. Tank (O2-only E port, pressurized water, water NOT whitelisted) -> hydro_turbine (dir=1, pulls from W)
  const tkHydro = createBuilding('tank', 0)
  tkHydro.closedMask = 15 ^ (1 << 1)
  tkHydro.topPortMask = 0 // bottom port
  setPortFilterList(tkHydro, 1, ['o2']) // water NOT whitelisted
  tkHydro.fluids = { water: 50 }
  tkHydro.pressure = 3
  const hydro = createBuilding('hydro_turbine', 1)
  const pHydroOut = createBuilding('pipe', 0)
  setBuildingAt(game, 2, 6, tkHydro)
  setBuildingAt(game, 3, 6, hydro)
  setBuildingAt(game, 4, 6, pHydroOut)

  // 10d. Tank (O2-only E port) -> powered gas_sep (dir=1, pulls from W)
  const tkSep = createBuilding('tank', 0)
  tkSep.closedMask = 15 ^ (1 << 1)
  tkSep.topPortMask = 1 << 1
  setPortFilterList(tkSep, 1, ['o2'])
  tkSep.fluids = { h2: 2000, o2: 2000 }
  const sep = createBuilding('gas_sep', 1)
  sep.targetGas = 'o2'
  const pSepA = createBuilding('pipe', 0)
  const pSepB = createBuilding('pipe', 0)
  const sepSolar = createBuilding('solar', 0)
  setBuildingAt(game, 8, 2, tkSep)
  setBuildingAt(game, 9, 2, sep)
  setBuildingAt(game, 10, 2, pSepA)
  setBuildingAt(game, 9, 3, pSepB)
  setBuildingAt(game, 9, 1, sepSolar)

  // 10e. Tank (O2-only E port, liquid water NOT whitelisted) -> steam_trap (dir=1, pulls from W)
  const tkTrap = createBuilding('tank', 0)
  tkTrap.closedMask = 15 ^ (1 << 1)
  tkTrap.topPortMask = 0
  setPortFilterList(tkTrap, 1, ['o2']) // water NOT whitelisted
  tkTrap.fluids = { water: 50 }
  const trap = createBuilding('steam_trap', 1)
  const pTrapOut = createBuilding('pipe', 0)
  setBuildingAt(game, 8, 5, tkTrap)
  setBuildingAt(game, 9, 5, trap)
  setBuildingAt(game, 10, 5, pTrapOut)

  for (let i = 0; i < 6; i++) stepSimulation(game, 0.2)

  assert.ok(
    !((pRegOut.fluids.h2 ?? 0) > 0.01) && !((reg.inFluids?.h2 ?? 0) > 0.01),
    'v42 #1: Regulator respects tank whitelist (zero H2 leaked)',
  )
  assert.ok(
    (pRegOut.fluids.o2 || 0) > 10 || (reg.inFluids?.o2 || 0) > 10,
    'v42 #1: Regulator still pulls whitelisted O2',
  )
  assert.ok(
    Math.abs((tkTurb.fluids.h2 || 0) - 2000) < 0.01 && Math.abs((tkTurb.fluids.steam || 0) - 2000) < 0.01,
    'v42 #1: Turbine respects tank whitelist (zero H2/steam consumed)',
  )
  assert.ok((tkTurb.fluids.o2 || 0) < 1995, 'v42 #1: Turbine still consumes whitelisted O2')
  assert.ok(
    Math.abs((tkHydro.fluids.water || 0) - 50) < 0.01 && !((pHydroOut.fluids.water ?? 0) > 0.01),
    'v42 #1: Hydro turbine respects tank whitelist (zero water pulled)',
  )
  assert.ok(
    !((pSepA.fluids.h2 ?? 0) > 0.01) &&
      !((pSepB.fluids.h2 ?? 0) > 0.01) &&
      Math.abs((tkSep.fluids.h2 || 0) - 2000) < 0.01,
    'v42 #1: Gas separator respects tank whitelist (zero H2 pulled)',
  )
  assert.ok(
    Math.abs((tkTrap.fluids.water || 0) - 50) < 0.01 && !((pTrapOut.fluids.water ?? 0) > 0.01),
    'v42 #1: Steam trap respects tank whitelist (zero water pulled)',
  )
})

test('11. 清空过滤器', () => {
  // 11. v42 Fix #2: Cleared v39-migrated filters stay cleared after save + reload (no resurrection)
  restoreLegacyFilters()
  assert.ok(saveGame(game))
  setBuildingAt(game, 10, 10, null)
  setBuildingAt(game, 11, 10, null)
  assert.ok(loadGame(game))
  assert.deepStrictEqual(
    getPortFilterList(placed('smelter', 10, 10), 0),
    [],
    'v42 #2: Cleared smelter solid filter does not resurrect after reload',
  )
  assert.deepStrictEqual(
    getPortFilterList(placed('smelter', 10, 10), 1),
    [],
    'v42 #2: Cleared smelter gas filter does not resurrect after reload',
  )
  assert.deepStrictEqual(
    getPortFilterList(placed('chamber_ext', 11, 10), 2),
    [],
    'v42 #2: Cleared chamber_ext solid filter does not resurrect after reload',
  )
  assert.deepStrictEqual(
    getPortFilterList(placed('chamber_ext', 11, 10), 3),
    [],
    'v42 #2: Cleared chamber_ext gas filter does not resurrect after reload',
  )
})

test('12. 热腔反应缓冲区', async () => {
  restoreLegacyFilters()
  // 12. v42 Fix #3: Binary save/load preserves thermal chamber mid-reaction buffers (gasOutBuf/gasesIn/liqOutBuf/outputQueue)
  const smMid = placed('smelter', 10, 10)
  smMid.activeRuleId = 'copper_smelting'
  smMid.progress = 0.42
  smMid.gasesIn = { o2: 52.5 }
  smMid.gasOutBuf = { so2: 8.3 }
  smMid.liqOutBuf = { water: 0.65 }
  smMid.outputQueue = [
    { type: 'copper_ingot', temp: 420, mat: { label: 'copper' } },
    { type: 'feo', temp: 380, mat: { label: 'iron' } },
  ]
  const codeV42 = await encodeSaveString(game)
  setBuildingAt(game, 10, 10, null)
  const infoV42 = await decodeAndApplySaveString(game, codeV42)
  assert.ok(infoV42, 'v42 #3: Binary v42 decode ok')
  const smRestored = placed('smelter', 10, 10)
  assert.strictEqual(smRestored.activeRuleId, 'copper_smelting', 'v42 #3: activeRuleId preserved')
  assert.ok(
    Math.abs((smRestored.gasOutBuf.so2 || 0) - 8.3) < 0.05,
    `v42 #3: Pending SO2 gasOutBuf preserved (got ${smRestored.gasOutBuf.so2})`,
  )
  assert.ok(
    Math.abs((smRestored.gasesIn.o2 || 0) - 52.5) < 0.05,
    `v42 #3: Pending O2 gasesIn preserved (got ${smRestored.gasesIn.o2})`,
  )
  assert.ok(
    Math.abs((smRestored.liqOutBuf.water || 0) - 0.65) < 0.05,
    `v42 #3: Pending water liqOutBuf preserved (got ${smRestored.liqOutBuf.water})`,
  )
  assert.strictEqual(smRestored.outputQueue.length, 2, 'v42 #3: Pending outputQueue length preserved')
  assert.strictEqual(
    requiredAt(smRestored.outputQueue, 0).type,
    'copper_ingot',
    'v42 #3: outputQueue[0] type preserved',
  )
  assert.strictEqual(
    requiredAt(smRestored.outputQueue, 1).type,
    'feo',
    'v42 #3: outputQueue[1] type preserved',
  )
})
