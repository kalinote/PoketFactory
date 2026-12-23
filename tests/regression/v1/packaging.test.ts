import { findClearRow, placed, selectCell } from './setup'

import { game } from '@/app/session'
import { createLegacyBuilding as createBuilding } from '@/buildings/factory'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { loadGame, saveGame } from '@/persistence/local'
import { buildCastMaterial } from '@/simulation/chemistry/materials'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { stepSimulation } from '@/simulation/step'
import { updateInspector } from '@/ui/inspector/inspector'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { setBuildingAt } from '@/world/grid'
import assert from 'node:assert'
import { test } from 'vitest'
import { getNode } from '../dom'

test('26. 打包与灌装', async () => {
  // ===== Test Suite 26: Packer (count/timer/unpack) & Bottler (fill/empty) + Lossless Save =====
  const y26 = findClearRow(32)
  for (let x = 2; x <= 14; x++) {
    setBuildingAt(game, x, y26, null)
    setBuildingAt(game, x, y26 + 1, null)
    setBuildingAt(game, x, y26 + 2, null)
  }

  // 26a. Packer count mode (wait until exact count, then pack; unpack restores all items & mats)
  const pkCount = createBuilding('packer', 1)
  pkCount.mode = 'pack'
  pkCount.packPolicy = 'count'
  pkCount.packTargetCount = 5
  const bOutC = createBuilding('belt', 1)
  const bStopC = createBuilding('solar', 0)
  setBuildingAt(game, 4, y26, pkCount)
  setBuildingAt(game, 5, y26, bOutC)
  setBuildingAt(game, 6, y26, bStopC)

  const alloyMat26 = buildCastMaterial({ fe: 0.6, cu: 0.4 }, 'gear')
  assert.strictEqual(tryInsertItem(game, 4, y26, 'iron_ingot', 1, 60), true)
  assert.strictEqual(tryInsertItem(game, 4, y26, 'copper_ingot', 1, 70), true)
  assert.strictEqual(tryInsertItem(game, 4, y26, 'gear', 1, 80, alloyMat26), true)
  assert.strictEqual(tryInsertItem(game, 4, y26, 'coal', 1, 25), true)
  for (let i = 0; i < 60; i++) stepSimulation(game, 0.05) // 3s with only 4/5 items
  assert.strictEqual(
    bOutC.item,
    null,
    'Suite 26a: Count-mode packer waits indefinitely when below target count (4/5)',
  )
  assert.strictEqual(pkCount.buf.length, 4, 'Suite 26a: 4 items remain buffered')
  // 5th item triggers package dispatch
  assert.strictEqual(tryInsertItem(game, 4, y26, 'lead_ingot', 1, 90), true)
  stepSimulation(game, 0.05)
  const packageItem = placed('belt', 5, y26).item
  assert.ok(
    packageItem && packageItem.type === 'package',
    'Suite 26a: Count-mode packer emits package once 5/5 reached',
  )
  assert.strictEqual(packageItem.mat?.items?.length, 5, 'Suite 26a: Package contains all 5 items')
  assert.strictEqual(
    packageItem.mat?.items?.[2]?.mat?.fullName,
    '铁铜合金齿轮',
    'Suite 26a: Inner alloy gear mat preserved in package',
  )

  // Unpack mode on same packer building type
  const pkUnpack = createBuilding('packer', 1)
  pkUnpack.mode = 'unpack'
  const stUnpack = createBuilding('storage', 1)
  stUnpack.outPaused = true
  setBuildingAt(game, 8, y26, pkUnpack)
  setBuildingAt(game, 9, y26, stUnpack)
  assert.strictEqual(
    tryInsertItem(game, 8, y26, 'iron_ore', 1, 25),
    false,
    'Suite 26a: Unpack mode rejects non-package items',
  )
  assert.strictEqual(
    tryInsertItem(game, 8, y26, 'package', 1, packageItem.temp, packageItem.mat),
    true,
    'Suite 26a: Unpack mode accepts package',
  )
  for (let i = 0; i < 12; i++) stepSimulation(game, 0.05)
  assert.strictEqual(stUnpack.items.length, 5, 'Suite 26a: Unpacker outputs all 5 inner items')
  assert.strictEqual(
    stUnpack.items[2]?.mat?.fullName,
    '铁铜合金齿轮',
    'Suite 26a: Unpacked alloy gear preserves exact mat',
  )

  // 26b. Packer timer mode: empty never emits, partial emits at 2s, full-16 blocks belt until 2s
  const pkTimer = createBuilding('packer', 1)
  pkTimer.mode = 'pack'
  pkTimer.packPolicy = 'timer'
  pkTimer.packIntervalSec = 2.0
  const bOutT = createBuilding('belt', 1)
  setBuildingAt(game, 4, y26 + 1, pkTimer)
  setBuildingAt(game, 5, y26 + 1, bOutT)
  setBuildingAt(game, 6, y26 + 1, createBuilding('solar', 0))
  // Empty -> 3s -> no package
  for (let i = 0; i < 60; i++) stepSimulation(game, 0.05)
  assert.strictEqual(bOutT.item, null, 'Suite 26b: Timer-mode packer does NOT emit when empty')
  // Partial (3 items) -> 1.5s still waiting -> 2.05s emits 3-item package
  for (let k = 0; k < 3; k++) assert.strictEqual(tryInsertItem(game, 4, y26 + 1, 'iron_ore', 1, 25), true)
  for (let i = 0; i < 30; i++) stepSimulation(game, 0.05) // 1.5s
  assert.strictEqual(bOutT.item, null, 'Suite 26b: Timer-mode packer does not emit before 2.0s')
  for (let i = 0; i < 12; i++) stepSimulation(game, 0.05) // +0.6s => 2.1s
  const partialPack = placed('belt', 5, y26 + 1).item
  assert.ok(
    partialPack?.type === 'package' && partialPack.mat?.items?.length === 3,
    'Suite 26b: Timer-mode packer emits partial 3-item package at 2.0s',
  )
  bOutT.item = null
  // Full 16 items -> 17th blocked -> still blocked at 1.0s -> emits 16-item package at 2.05s
  for (let k = 0; k < 16; k++) assert.strictEqual(tryInsertItem(game, 4, y26 + 1, 'copper_ore', 1, 25), true)
  assert.strictEqual(
    tryInsertItem(game, 4, y26 + 1, 'copper_ore', 1, 25),
    false,
    'Suite 26b: Timer-mode packer blocks 17th item when full (16/16)',
  )
  for (let i = 0; i < 20; i++) stepSimulation(game, 0.05) // 1.0s
  assert.strictEqual(bOutT.item, null, 'Suite 26b: Full 16-item timer packer still waits until 2.0s')
  assert.strictEqual(
    tryInsertItem(game, 4, y26 + 1, 'copper_ore', 1, 25),
    false,
    'Suite 26b: Belt remains blocked while full & waiting for timer',
  )
  for (let i = 0; i < 22; i++) stepSimulation(game, 0.05) // +1.1s => 2.1s
  const fullPack = placed('belt', 5, y26 + 1).item
  assert.ok(
    fullPack?.type === 'package' && fullPack.mat?.items?.length === 16,
    'Suite 26b: Full 16-item package emitted once 2.0s timer expires',
  )

  // 26c. Bottler fill mode (mixed liquid -> canister) & empty mode (canister -> pipe) + gas canister
  const pSrc = createBuilding('pipe', 1)
  pSrc.fluids = { water: 6, ch3oh: 4 }
  pSrc.temp = 42
  syncLegacyFluidFields(pSrc)
  const btFill = createBuilding('bottler', 1)
  btFill.mode = 'fill'
  const bCanOut = createBuilding('belt', 1)
  setBuildingAt(game, 3, y26 + 2, pSrc)
  setBuildingAt(game, 4, y26 + 2, btFill)
  setBuildingAt(game, 5, y26 + 2, bCanOut)
  setBuildingAt(game, 6, y26 + 2, createBuilding('solar', 0))
  for (let i = 0; i < 30; i++) stepSimulation(game, 0.05) // 1.5s
  assert.ok(
    bCanOut.item && bCanOut.item.type === 'canister',
    'Suite 26c: Bottler fills and emits a fluid canister onto conveyor belt',
  )
  assert.ok(
    Math.abs((bCanOut.item.mat?.fluids?.water || 0) - 6) < 0.2 &&
      Math.abs((bCanOut.item.mat?.fluids?.ch3oh || 0) - 4) < 0.2,
    'Suite 26c: Canister preserves exact mixed fluid composition (6L water + 4L ch3oh)',
  )

  const btEmpty = createBuilding('bottler', 1)
  btEmpty.mode = 'empty'
  const pDst = createBuilding('pipe', 1)
  setBuildingAt(game, 8, y26 + 2, btEmpty)
  setBuildingAt(game, 9, y26 + 2, pDst)
  assert.strictEqual(
    tryInsertItem(game, 8, y26 + 2, 'canister', 1, bCanOut.item.temp, bCanOut.item.mat),
    true,
    'Suite 26c: Empty-mode bottler accepts fluid canister',
  )
  for (let i = 0; i < 30; i++) stepSimulation(game, 0.05)
  assert.ok(
    Math.abs((pDst.fluids.water || 0) - 6) < 0.25 && Math.abs((pDst.fluids.ch3oh || 0) - 4) < 0.25,
    `Suite 26c: Emptied canister fluids flow into destination pipe (water=${pDst.fluids.water}, ch3oh=${pDst.fluids.ch3oh})`,
  )

  // 26d. Save/load round-trip (JSON & binary string) for packer, bottler, package containing canister + alloy gear
  const bNested = createBuilding('belt', 1)
  bNested.item = {
    type: 'package',
    temp: 45,
    mat: {
      kind: 'package',
      items: [
        { type: 'gear', temp: 80, mat: alloyMat26 },
        {
          type: 'canister',
          temp: 42,
          mat: { kind: 'canister', fluidKind: 'liquid', fluids: { water: 6, ch3oh: 4 }, temp: 42 },
        },
      ],
    },
    meltProg: 0,
    progress: 0.5,
    fromDir: 3,
    moved: false,
  }
  setBuildingAt(game, 8, y26 + 1, bNested)
  setBuildingAt(game, 9, y26 + 1, createBuilding('solar', 0))

  assert.ok(saveGame(game))
  assert.ok(loadGame(game))
  assert.strictEqual(placed('packer', 4, y26 + 1).type, 'packer', 'Suite 26d: Packer survives JSON save/load')
  assert.strictEqual(
    placed('packer', 4, y26 + 1).packPolicy,
    'timer',
    'Suite 26d: Packer timer policy survives JSON save/load',
  )
  assert.strictEqual(
    placed('bottler', 8, y26 + 2).type,
    'bottler',
    'Suite 26d: Bottler survives JSON save/load',
  )
  assert.strictEqual(
    placed('bottler', 8, y26 + 2).mode,
    'empty',
    'Suite 26d: Bottler empty mode survives JSON save/load',
  )
  assert.strictEqual(
    placed('belt', 8, y26 + 1).item?.mat?.items?.[1]?.mat?.fluids?.ch3oh,
    4,
    'Suite 26d: Canister inside package survives JSON save/load',
  )

  const sc26 = await encodeSaveString(game)
  await decodeAndApplySaveString(game, sc26)
  assert.strictEqual(
    placed('packer', 4, y26 + 1).type,
    'packer',
    'Suite 26d: Packer survives binary save string',
  )
  assert.strictEqual(
    placed('packer', 4, y26 + 1).packPolicy,
    'timer',
    'Suite 26d: Packer timer policy survives binary save string',
  )
  assert.strictEqual(
    placed('packer', 4, y26 + 1).packIntervalSec,
    2.0,
    'Suite 26d: Packer interval survives binary save string',
  )
  assert.strictEqual(
    placed('bottler', 8, y26 + 2).type,
    'bottler',
    'Suite 26d: Bottler survives binary save string',
  )
  assert.strictEqual(
    placed('bottler', 8, y26 + 2).mode,
    'empty',
    'Suite 26d: Bottler empty mode survives binary save string',
  )
  const restoredPkg = placed('belt', 8, y26 + 1).item
  assert.ok(restoredPkg)
  assert.strictEqual(restoredPkg.type, 'package', 'Suite 26d: Package item survives binary save string')
  assert.strictEqual(
    restoredPkg.mat?.items?.[0]?.mat?.fullName,
    '铁铜合金齿轮',
    'Suite 26d: Alloy gear inside package survives binary save string',
  )
  assert.ok(
    Math.abs((restoredPkg.mat?.items?.[1]?.mat?.fluids?.water || 0) - 6) < 0.05 &&
      Math.abs((restoredPkg.mat?.items?.[1]?.mat?.fluids?.ch3oh || 0) - 4) < 0.05,
    'Suite 26d: Mixed-fluid canister inside package survives binary save string losslessly',
  )

  // 26e. Live inspector status refresh for packer (#inspActualPackerCount & #inspActualPackerTimer)
  const pkUi = createBuilding('packer', 1)
  pkUi.mode = 'pack'
  pkUi.packPolicy = 'count'
  pkUi.packTargetCount = 12
  setBuildingAt(game, 3, y26, pkUi)
  selectCell(3, y26)
  updateInspector()
  assert.ok(getNode('inspActualPackerCount'), 'Suite 26e: #inspActualPackerCount rendered in inspector')
  assert.strictEqual(
    getNode('inspActualPackerCount').textContent,
    '已装 0/12 个',
    'Suite 26e: Initial count readout is 0/12',
  )
  pkUi.buf.push(
    { type: 'iron_ore', temp: 25 },
    { type: 'iron_ore', temp: 25 },
    { type: 'iron_ore', temp: 25 },
  )
  updateInspectorStatusOnly()
  assert.strictEqual(
    getNode('inspActualPackerCount').textContent,
    '已装 3/12 个',
    'Suite 26e: #inspActualPackerCount updates live via updateInspectorStatusOnly',
  )
  pkUi.packPolicy = 'timer'
  pkUi.packIntervalSec = 10
  pkUi.packTimer = 3.5
  updateInspector()
  pkUi.packTimer = 6.0
  updateInspectorStatusOnly()
  assert.ok(
    getNode('inspActualPackerTimer').textContent.includes('已装 3/16') &&
      getNode('inspActualPackerTimer').textContent.includes('剩 4.0s'),
    `Suite 26e: #inspActualPackerTimer updates live (got: ${getNode('inspActualPackerTimer').textContent})`,
  )
})
