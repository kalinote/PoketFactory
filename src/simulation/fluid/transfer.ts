import { cellLimits, media, fuelGases, liquidOutlet } from '@/data/electrochem'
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
): number {
  if (totalSend <= 1e-6 || !inBounds(tx, ty)) return 0
  const srcKind = getFluidMapKind(srcMap)
  if (!srcKind) return 0
  const srcTot = getFluidTotal(srcMap)
  if (srcTot <= 1e-6) return 0
  if (isHub(game, tx, ty)) {
    return deliverFluidToHub(game, srcMap, totalSend, tx, ty)
  }
  const dst = getBuildingAt(game, tx, ty)
  if (!dst) return 0
  if (dst.type === 'bridge') {
    const dest = resolveThroughBridge(game, tx, ty, outDir)
    if (!dest.b || !dest.bridges.length) return 0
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
    )
    if (moved > 1e-5) {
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
  const fromDir = (outDir + 2) % 4
  if (isPortClosed(dst, fromDir)) return 0

  // 1. Exhaust vent (gas only)
  if (dst.type === 'vent') {
    if (srcKind !== 'gas') return 0
    dst.venting = true
    emitGas(game, tx, ty, srcMap, totalSend, addTemp)
    dst.dischargedSL = (dst.dischargedSL ?? 0) + totalSend
    return totalSend
  }

  // 2. Standard fluid container (pipe, hp_pipe, valve, tank, hp_tank) + tank_ext
  if (dst.type === 'tank_ext') {
    const th = getTankHost(game, tx, ty)
    if (!th || getPressureTier(th.b.type) !== outTier) return 0
    refreshTankLimits(game, th.x, th.y, th.b)
    return mixFluidMapInto(th.b, srcMap, totalSend, addTemp)
  }
  if (isContainer(dst)) {
    if (getPressureTier(dst.type) !== outTier) return 0
    if (dst.type === 'valve' && (!dst.open || dst.dir !== outDir)) return 0
    if (isTankBuilding(dst)) refreshTankLimits(game, tx, ty, dst)
    const vMult = dst.type === 'valve' ? (dst.flowRate ?? 1.0) : 1.0
    return mixFluidMapInto(dst, srcMap, totalSend * vMult, addTemp)
  }

  // A machine which consumes only the water fraction would destroy the
  // dissolved charge when the source debits this mixture proportionally.
  if (
    srcMap.carbonated_water &&
    (isChamber(dst) ||
      dst.type === 'chamber_ext' ||
      dst.type === 'caster' ||
      dst.type === 'cell' ||
      dst.type === 'electrolyzer')
  )
    return 0

  // Mixed air needs a pipe or a separator before a selective consumer.
  if (srcMap.n2 && (isChamber(dst) || dst.type === 'chamber_ext' || dst.type === 'cell')) return 0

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
    if (srcKind === 'liquid') {
      const maxL = 2.5 + st.extCount * 1.5
      let movedSum = 0
      const wIn = srcMap.water || 0
      if (wIn > 1e-6) {
        const room = Math.max(0, maxL - (host.b.waterInL || 0))
        const actual = Math.min(room, totalSend * (wIn / srcTot))
        if (actual > 1e-6) {
          host.b.waterInL = (host.b.waterInL || 0) + actual
          movedSum += actual
        }
      }
      const mIn = srcMap.ch3oh || 0
      if (mIn > 1e-6) {
        const room = Math.max(0, maxL - (host.b.ch3ohInL || 0))
        const actual = Math.min(room, totalSend * (mIn / srcTot))
        if (actual > 1e-6) {
          host.b.ch3ohInL = (host.b.ch3ohInL || 0) + actual
          movedSum += actual
        }
      }
      return movedSum
    } else {
      if (!host.b.gasesIn) host.b.gasesIn = {}
      let movedSum = 0
      for (const gk of ['o2', 'co', 'co2', 'steam', 'h2']) {
        const v = srcMap[gk] || 0
        if (v <= 1e-6) continue
        const want = totalSend * (v / srcTot)
        const room = Math.max(0, st.gasInCap - (host.b.gasesIn[gk] || 0))
        const add = Math.min(room, want)
        if (add > 1e-6) {
          host.b.gasesIn[gk] = (host.b.gasesIn[gk] || 0) + add
          movedSum += add
        }
      }
      if (movedSum > 1e-6 && addTemp > (host.b.chamberTemp ?? AMBIENT_TEMP)) {
        host.b.chamberTemp =
          (host.b.chamberTemp ?? AMBIENT_TEMP) +
          (addTemp - (host.b.chamberTemp ?? AMBIENT_TEMP)) * Math.min(0.08, movedSum * 0.00012)
      }
      return movedSum
    }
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
    const frac = actual / srcTot
    for (const [k, v] of Object.entries(srcMap)) {
      dstMap[k] = (dstMap[k] || 0) + v * frac
    }
    const unitCp = srcKind === 'gas' ? 0.28 : 35
    const cCore = 180 + curTot * unitCp
    const cAdd = actual * unitCp
    dst.temp =
      (cCore * (typeof dst.temp === 'number' ? dst.temp : AMBIENT_TEMP) + cAdd * addTemp) / (cCore + cAdd)
    syncLegacyFluidFields(dst)
    return actual
  }

  // 3b. Direct push into Casting Machine (accepts ANY liquid / molten alloy!)
  if (dst.type === 'caster') {
    if (srcKind !== 'liquid' || fromDir === dst.dir) return 0
    if (!dst.inFluids) dst.inFluids = {}
    const curTot = getFluidTotal(dst.inFluids)
    const room = Math.max(0, 6.0 - curTot)
    const actual = Math.min(room, totalSend)
    if (actual <= 1e-5) return 0
    const frac = actual / srcTot
    for (const [k, v] of Object.entries(srcMap)) {
      if (v > 0 && FLUIDS[k] && FLUIDS[k].kind === 'liquid') {
        dst.inFluids[k] = (dst.inFluids[k] || 0) + v * frac
      }
    }
    dst.inTemp = (curTot * (dst.inTemp ?? addTemp) + actual * addTemp) / (curTot + actual)
    return actual
  }

  // 3c. Direct push into Electrochemical Cell (electrolyte liquid or H2/O2 fuel gas)
  if (dst.type === 'cell') {
    if (fromDir === dst.dir || fromDir === liquidOutlet(dst)) return 0
    if (srcKind === 'liquid') {
      if (!dst.electrolyte) dst.electrolyte = {}
      let movedSum = 0
      for (const lk of media) {
        const v = srcMap[lk] || 0
        if (v <= 1e-6) continue
        const curTot = getFluidTotal(dst.electrolyte)
        const room = Math.max(0, cellLimits.liquid - curTot)
        const add = Math.min(room, totalSend * (v / srcTot))
        if (add > 1e-6) {
          dst.electrolyte[lk] = (dst.electrolyte[lk] || 0) + add
          movedSum += add
        }
      }
      return movedSum
    } else if (srcKind === 'gas') {
      if (!dst.gasIn) dst.gasIn = {}
      let movedSum = 0
      for (const gk of fuelGases) {
        const v = srcMap[gk] || 0
        if (v <= 1e-6) continue
        const room = Math.max(0, cellLimits.gas - (dst.gasIn[gk] || 0))
        const add = Math.min(room, totalSend * (v / srcTot))
        if (add > 1e-6) {
          dst.gasIn[gk] = (dst.gasIn[gk] || 0) + add
          movedSum += add
        }
      }
      return movedSum
    }
    return 0
  }

  // 4. Direct push into Electrolyzer (liquid water only)
  if (dst.type === 'electrolyzer') {
    if (srcKind !== 'liquid' || (srcMap.water ?? 0) <= 0) return 0
    const hDir = typeof dst.h2OutDir === 'number' ? dst.h2OutDir : dst.dir
    const oDir = typeof dst.o2OutDir === 'number' ? dst.o2OutDir : (dst.dir + 1) % 4
    if (fromDir === hDir || fromDir === oDir) return 0
    const room = Math.max(0, 3.0 - (dst.waterInL || 0))
    const actual = Math.min(room, totalSend * ((srcMap.water || 0) / srcTot))
    if (actual > 1e-6) dst.waterInL = (dst.waterInL || 0) + actual
    return actual
  }

  // 5. Direct serial chaining into fluid machines via built-in intake manifold (inFluids)
  let accept = false
  let inCap = srcKind === 'gas' ? 1400 : 100
  if (dst.type === 'turbine' && fromDir === (dst.dir + 2) % 4 && srcKind === 'gas') {
    accept = true
  } else if (
    dst.type === 'hydro_turbine' &&
    fromDir === (dst.dir + 2) % 4 &&
    srcKind === 'liquid' &&
    (srcMap.water || 0) > 0
  ) {
    accept = true
  } else if (dst.type === 'compressor' && fromDir === (dst.dir + 2) % 4 && outTier === 'low') {
    accept = true
  } else if (dst.type === 'regulator' && fromDir === (dst.dir + 2) % 4 && outTier === 'high') {
    accept = true
    inCap = srcKind === 'gas' ? 8100 : 100
  } else if (dst.type === 'gas_sep' && srcKind === 'gas') {
    const pDir = typeof dst.pureOutDir === 'number' ? dst.pureOutDir : dst.dir
    const wDir = typeof dst.wasteOutDir === 'number' ? dst.wasteOutDir : (dst.dir + 1) % 4
    if (fromDir !== pDir && fromDir !== wDir) accept = true
  } else if (dst.type === 'steam_trap' && outTier === 'low' && srcKind === 'liquid' && fromDir !== dst.dir) {
    accept = true
  }

  if ('control' in dst && dst.control && !dst.control.running) return 0
  if (!accept || !hasIntake(dst)) return 0
  if (!dst.inFluids) dst.inFluids = {}
  const curKind = getFluidMapKind(dst.inFluids)
  if (curKind && curKind !== srcKind) return 0
  const curTot = getFluidTotal(dst.inFluids)
  const room = Math.max(0, inCap - curTot)
  const actual = Math.min(room, totalSend)
  if (actual <= 1e-6) return 0
  const frac = actual / srcTot
  for (const [k, v] of Object.entries(srcMap)) {
    if (v > 0) dst.inFluids[k] = (dst.inFluids[k] || 0) + v * frac
  }
  const newTot = curTot + actual
  dst.inTemp = (curTot * (dst.inTemp ?? addTemp) + actual * addTemp) / newTot
  dst.inPress = Math.max(dst.inPress || 0, outPress)
  return actual
}

export function getDirectIntakeProxy(b: DirectIntake): DirectSource | null {
  if (!b.inFluids) return null
  const tot = getFluidTotal(b.inFluids)
  if (tot <= 0.01) {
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
