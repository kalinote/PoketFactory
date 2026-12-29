import { isStopped } from '@/buildings/kinds'
import { blocksPlanar } from '@/world/space/geometry'
import { castingDie } from '@/data/components'
import { channelTemperature } from '../thermal/wall'
import { mixedTemperature } from '../thermal/physics'
import { fillSplitFeed } from '../production/splitFeed'
import { fillCellFeed, fillChamber, canCast, directCapacity } from './feed'
import { liquidOutlet } from '@/data/electrochem'
import {
  getChamberHost,
  getChamberStats,
  isChamberDirFuelIn,
  isChamberDirGasOut,
  isChamberDirSolidOut,
} from '@/buildings/chambers'
import { resolveThroughBridge } from '@/buildings/connections'
import { hasIntake, isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { isHxFluidOpen } from '@/buildings/ports'
import { getTankHost, refreshTankLimits } from '@/buildings/tanks'
import type { DirectIntake, DirectSource } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { rotate } from '@/core/directions'
import { trackTransfer } from './meter'
import { AMBIENT_TEMP, PIPE_CAP_L } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { emitGas } from '../environment/media'
import { deliverFluidToHub } from '@/progression/stages'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import {
  ensureFluidsMap,
  getFluidMapKind,
  getFluidTotal,
  getGasCapSL,
  getPressureTier,
  getPrimaryFluidKey,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { getBuildingAt, inBounds, isHub } from '@/world/grid'

export function pushFluidToTarget(
  game: GameState,
  tx: number,
  ty: number,
  outDir: number,
  srcMap: Amounts,
  totalSend: number,
  addTemp: number,
  outTier = 'low',
  outPress = 0,
  mode: 'preview' | 'deliver' | 'space' = 'deliver',
  admit = mixFluidMapInto,
): number {
  // A sender with multiple coproducts checks every port before making
  // the first delivery. Preview follows exactly the same admission rules.
  const preview = mode === 'preview'
  if (totalSend <= 1e-6 || !inBounds(tx, ty)) return 0
  if (mode !== 'space' && blocksPlanar(game.world, tx, ty, outDir)) return 0
  const srcKind = getFluidMapKind(srcMap)
  if (!srcKind) return 0
  const srcTot = getFluidTotal(srcMap)
  if (srcTot <= 1e-6) return 0
  totalSend = Math.min(totalSend, srcTot)
  for (const k in srcMap) if (srcMap[k] && FLUIDS[k]?.kind !== srcKind) return 0
  if (isHub(game, tx, ty)) {
    if (preview) return totalSend
    return deliverFluidToHub(game, srcMap, totalSend, tx, ty)
  }
  const dst = getBuildingAt(game, tx, ty)
  if (!dst) return 0
  if (dst.type === 'bridge') {
    const dest = resolveThroughBridge(game, tx, ty, outDir)
    if (!dest.bridges.length || (!dest.b && !isHub(game, dest.x, dest.y))) return 0
    const moved = pushFluidToTarget(
      game,
      dest.x,
      dest.y,
      outDir,
      srcMap,
      totalSend,
      addTemp,
      outTier,
      outPress,
      mode,
      admit,
    )
    if (!preview && moved > 1e-5) {
      const pKey = getPrimaryFluidKey(srcMap)
      const col = pKey && FLUIDS[pKey] ? FLUIDS[pKey].color : outTier === 'high' ? '#f59e0b' : '#38bdf8'
      for (const br of dest.bridges) {
        if (outDir % 2 === 0) {
          br.nsPulse = 0.22
          br.nsColor = col
        } else {
          br.ewPulse = 0.22
          br.ewColor = col
        }
      }
    }
    return moved
  }
  const fromDir = rotate(outDir, 2)
  if (isPortClosed(dst, fromDir)) return 0

  // 1. Exhaust vent (gas only)
  if (dst.type === 'vent') {
    if (srcKind !== 'gas') return 0
    const moved = emitGas(game, tx, ty, srcMap, totalSend, addTemp, preview)
    if (!preview && moved > 0) {
      dst.venting = true
      dst.dischargedSL = (dst.dischargedSL ?? 0) + moved
    }
    return moved
  }

  // 2. Standard fluid container (pipe, hp_pipe, valve, tank, hp_tank) + tank_ext
  if (dst.type === 'tank_ext') {
    const th = getTankHost(game, tx, ty)
    if (!th || getPressureTier(th.b.type) !== outTier) return 0
    refreshTankLimits(game, th.x, th.y, th.b)
    const moved = admit(th.b, srcMap, totalSend, addTemp, preview)
    if (mode === 'deliver') trackTransfer(th.b, fromDir, -moved, srcKind === 'gas')
    return moved
  }
  if (isContainer(dst)) {
    if (getPressureTier(dst.type) !== outTier) return 0
    if (dst.type === 'valve' && (!dst.open || dst.dir !== outDir)) return 0
    if (isTankBuilding(dst)) refreshTankLimits(game, tx, ty, dst)
    const vMult = dst.type === 'valve' ? (dst.flowRate ?? 1.0) : 1.0
    const moved = admit(dst, srcMap, totalSend * vMult, addTemp, preview)
    if (mode === 'deliver') trackTransfer(dst, fromDir, -moved, srcKind === 'gas')
    return moved
  }

  // 3. Direct push into Thermal Chamber (smelter / furnace / chamber_ext)
  if (isChamber(dst) || dst.type === 'chamber_ext') {
    if (
      isChamberDirSolidOut(dst, fromDir) ||
      isChamberDirGasOut(dst, fromDir) ||
      isChamberDirFuelIn(dst, fromDir)
    )
      return 0
    const host = isChamber(dst) ? { x: tx, y: ty, b: dst } : getChamberHost(game, tx, ty)
    if (!host) return 0
    const st = getChamberStats(game, host.x, host.y)
    return fillChamber(host.b, st, srcMap, srcKind, totalSend, outTier, addTemp, preview)
  }

  // 3a. Direct push into Heat Exchanger (accepts low-pressure liquid OR gas when that side's fluid port is open)
  if (dst.type === 'heat_exchanger') {
    const intoSide = (outDir + 2) % 4
    if (dst.isolated || !isHxFluidOpen(dst, intoSide)) return 0
    if (srcKind !== 'liquid' && srcKind !== 'gas') return 0
    const dstMap = ensureFluidsMap(dst)
    const dstKind = getFluidMapKind(dstMap)
    if (dstKind && dstKind !== srcKind) return 0
    const curTot = getFluidTotal(dstMap)
    const capMax = srcKind === 'gas' ? getGasCapSL('pipe') : PIPE_CAP_L
    const room = Math.max(0, capMax - curTot)
    const actual = Math.min(room, totalSend)
    if (actual <= 1e-5) return 0
    if (preview) return actual
    const frac = actual / srcTot
    dst.temp = channelTemperature(dst.temp, dstMap, addTemp, srcMap, frac)
    for (const [k, v] of Object.entries(srcMap)) {
      dstMap[k] = (dstMap[k] || 0) + v * frac
    }
    syncLegacyFluidFields(dst)
    return actual
  }

  // 3b. Direct push into Casting Machine (liquid with a solid phase)
  if (dst.type === 'caster') {
    if (srcKind !== 'liquid' || fromDir === dst.dir || !canCast(srcMap)) return 0
    const curTot = getFluidTotal(dst.inFluids ?? {})
    const room = Math.max(0, castingDie.bufferL - curTot)
    const actual = Math.min(room, totalSend)
    if (actual <= 1e-5) return 0
    if (preview) return actual
    const frac = actual / srcTot
    dst.inFluids ??= {}
    dst.inTemp = mixedTemperature(dst.inTemp ?? addTemp, dst.inFluids, addTemp, srcMap, frac)
    for (const [k, v] of Object.entries(srcMap)) {
      if (v > 0 && FLUIDS[k] && FLUIDS[k].kind === 'liquid') {
        dst.inFluids[k] = (dst.inFluids[k] || 0) + v * frac
      }
    }
    return actual
  }

  // 3c. Direct push into Electrochemical Cell (any compatible medium or reactant gas)
  if (dst.type === 'cell') {
    if ((!dst.legacy && outTier !== 'low') || fromDir === dst.dir || fromDir === liquidOutlet(dst)) return 0
    return fillCellFeed(dst, srcKind, srcMap, totalSend, preview)
  }

  // A single liquid inlet cannot silently extract one solute from a stream.
  if (dst.type === 'electrolyzer') {
    const key = getPrimaryFluidKey(srcMap)
    if (
      srcKind !== 'liquid' ||
      !key ||
      srcMap[key] !== srcTot ||
      fromDir === dst.h2OutDir ||
      fromDir === dst.o2OutDir
    )
      return 0
    return fillSplitFeed(dst, key, totalSend, preview)
  }

  // 5. Direct serial chaining into fluid machines via built-in intake manifold (inFluids)
  if (isStopped(dst)) return 0
  if (!hasIntake(dst)) return 0
  const inCap = directCapacity(dst, fromDir, outTier, srcKind)
  if (!inCap) return 0
  const curKind = getFluidMapKind(dst.inFluids ?? {})
  if (curKind && curKind !== srcKind) return 0
  const curTot = getFluidTotal(dst.inFluids ?? {})
  const room = Math.max(0, inCap - curTot)
  const actual = Math.min(room, totalSend)
  if (actual <= 1e-6) return 0
  if (preview) return actual
  dst.inFluids ??= {}
  const frac = actual / srcTot
  dst.inTemp = mixedTemperature(dst.inTemp ?? addTemp, dst.inFluids, addTemp, srcMap, frac)
  for (const [k, v] of Object.entries(srcMap)) {
    if (v > 0) dst.inFluids[k] = (dst.inFluids[k] || 0) + v * frac
  }
  dst.inPress =
    curTot > 1e-8 ? ((dst.inPress ?? 0) * curTot + outPress * actual) / (curTot + actual) : outPress
  return actual
}

export function getDirectIntakeProxy(b: DirectIntake): DirectSource | null {
  if (!b.inFluids) return null
  const tot = getFluidTotal(b.inFluids)
  if (tot <= 1e-8) {
    b.inFluids = {}
    b.inPress = 0
    return null
  }
  return {
    isDirect: true,
    fluids: b.inFluids,
    temp: b.inTemp ?? AMBIENT_TEMP,
    pressure: b.inPress ?? 0,
  }
}
