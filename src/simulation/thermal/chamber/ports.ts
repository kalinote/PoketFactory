import {
  internalChamberWall,
  isChamberDirFuelIn,
  isChamberDirGasOut,
  isChamberDirSolidOut,
} from '@/buildings/chambers'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import {
  getPortFilterList,
  isTankPortFluidAllowed,
  filterTankPortFluidMap,
  describeBlend,
} from '@/buildings/ports'
import { chargeLevel } from '../../fluid/feedSolutions'
import { addStock } from '../../chemistry/inventory'
import { getFluidMapKind, getFluidTotal } from '../../fluid/properties'
import { drawCharge, fillChamber } from '../../fluid/feed'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import { DX, DY } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { ensureFluidsMap, getPressureTier, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { inBounds } from '@/world/grid'

import type { ChamberStep, Exits, GasOutlets, GasPort } from './context'

export function pullReactants({ game, b, chamberTiles, cStats, dt }: ChamberStep) {
  // 1. Pull eligible fluids across all connected chamber tiles (host + extensions)
  for (const ct of chamberTiles) {
    for (const d of DIRECTIONS) {
      if (
        isPortClosed(ct.obj, d) ||
        isChamberDirSolidOut(ct.obj, d) ||
        isChamberDirGasOut(ct.obj, d) ||
        isChamberDirFuelIn(ct.obj, d)
      )
        continue
      const _cSrc = resolveFluidSourceAcrossBridge(game, ct.x, ct.y, d)
      if (!_cSrc) continue
      const nb = _cSrc.b
      if (!nb || !isContainer(nb)) continue
      const nbTier = getPressureTier(nb.type)
      const fMap = ensureFluidsMap(nb)
      let tookAny = false
      const vMult = nb.type === 'valve' ? (nb.open ? (nb.flowRate ?? 1.0) : 0) : 1.0
      const nbOutDir = (d + 2) % 4
      if (
        !nbTier ||
        vMult <= 0 ||
        isPortClosed(_cSrc.portObj ?? nb, nbOutDir) ||
        (nb.type === 'valve' && nb.dir !== nbOutDir)
      )
        continue
      if (!b.legacy || !ct.obj.legacy || (isTankBuilding(nb) && (!nb.legacy || !_cSrc.portObj.legacy))) {
        const stream = filterTankPortFluidMap(game, _cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, fMap)
        const kind = getFluidMapKind(stream)
        if (!kind) continue
        const rate =
          kind === 'gas'
            ? cStats.spec.gasRate
            : nbTier === 'high'
              ? cStats.spec.pressureFeedRate
              : cStats.spec.liquidRate
        const moved = fillChamber(b, cStats, stream, kind, rate * vMult * dt, nbTier, nb.temp)
        if (moved > 0) {
          addStock(fMap, stream, -moved / getFluidTotal(stream))
          syncLegacyFluidFields(nb)
        } else if (
          !b.flowWarning &&
          (kind === 'gas' || !Object.keys(stream).some((k) => chargeLevel(b, k) >= cStats.liquidInCap - 1e-6))
        ) {
          b.flowWarning = describeBlend(stream) + '。进料受阻，检查相态、压力等级、余量与尾气去向'
        }
        continue
      }
      const duct = b.type === 'furnace' && b.ducted
      if (duct) {
        const gases: Record<string, number> = {}
        let total = 0
        for (const [key, n] of Object.entries(fMap)) {
          if (
            FLUIDS[key]?.kind === 'gas' &&
            n > 0 &&
            isTankPortFluidAllowed(game, _cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, key)
          ) {
            gases[key] = n
            total += n
          }
        }
        const moved = fillChamber(b, cStats, gases, 'gas', cStats.spec.gasRate * vMult * dt, nbTier, nb.temp)
        if (moved > 0) {
          for (const [k, v] of Object.entries(gases)) fMap[k] = v * (1 - moved / total)
          tookAny = true
        }
      }
      for (const [key, amount] of Object.entries(fMap)) {
        if (duct && FLUIDS[key]?.kind === 'gas') continue
        if (
          amount <= 1e-8 ||
          !isTankPortFluidAllowed(game, _cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, key)
        )
          continue
        if (drawCharge(b, cStats, fMap, key, nbTier, nb.temp, vMult * dt) > 0) tookAny = true
      }
      if (tookAny) syncLegacyFluidFields(nb)
    }
  }
}

export function collectGasOutlets({ game, b, chamberTiles }: ChamberStep): GasOutlets {
  const openGasPushPorts: GasPort[] = []
  for (const ct of chamberTiles) {
    for (const d of DIRECTIONS) {
      if (isPortClosed(ct.obj, d) || !isChamberDirGasOut(ct.obj, d)) continue
      const gx = ct.x + DX[d]
      const gy = ct.y + DY[d]
      if (!inBounds(gx, gy)) continue
      if (internalChamberWall(game, b, gx, gy)) continue
      const flt = getPortFilterList(ct.obj, d).filter((k) => !!FLUIDS[k])
      openGasPushPorts.push({ obj: ct.obj, d, gx, gy, filter: flt })
    }
  }
  const claimedFluidsAll = new Set<string>()
  for (const p of openGasPushPorts) {
    for (const k of p.filter) claimedFluidsAll.add(k)
  }
  const canExportGasViaPorts = (gk: string) =>
    openGasPushPorts.some((p) => !b.legacy || p.filter.length === 0 || p.filter.includes(gk))

  return { openGasPushPorts, claimedFluidsAll, canExportGasViaPorts }
}

export function collectExits({ game, b, chamberTiles }: ChamberStep): Exits {
  if (!Array.isArray(b.outputQueue)) b.outputQueue = []
  if (b.outputItem) {
    b.outputQueue.push({ type: b.outputItem, temp: b.outputTemp ?? b.chamberTemp })
    b.outputItem = null
  }

  // Count usable open solid & gas output ports across the entire chamber system (host + extensions, multi-port v40)
  const openSolidPorts = []
  let openGasCount = 0
  for (const ct of chamberTiles) {
    for (const d of DIRECTIONS) {
      const nx = ct.x + DX[d],
        ny = ct.y + DY[d]
      if (internalChamberWall(game, b, nx, ny)) continue
      if (isPortClosed(ct.obj, d)) continue
      if (isChamberDirSolidOut(ct.obj, d)) {
        openSolidPorts.push({
          d,
          sx: nx,
          sy: ny,
          filter: getPortFilterList(ct.obj, d).filter((k) => !!ITEMS[k]),
        })
      } else if (isChamberDirGasOut(ct.obj, d)) {
        openGasCount++
      }
    }
  }

  return { openGasCount, openSolidPorts }
}

export function sendSolids({ game, b }: ChamberStep, { openSolidPorts }: Exits) {
  if (b.outputQueue.length > 0 && openSolidPorts.length > 0) {
    // v40 2-Pass Whitelist Routing across all open solid output ports
    const claimedSolids = new Set<string>()
    for (const p of openSolidPorts) {
      for (const k of p.filter) claimedSolids.add(k)
    }
    const fltSolidPorts = openSolidPorts.filter((p) => p.filter.length > 0)
    const rrS = (b.solidPortRR || 0) % Math.max(1, fltSolidPorts.length)
    let anyFltSolidSent = false
    for (let i = 0; i < fltSolidPorts.length && b.outputQueue.length > 0; i++) {
      const p = requiredAt(fltSolidPorts, (rrS + i) % fltSolidPorts.length)
      const pickIdx = b.outputQueue.findIndex((it) => p.filter.includes(it.type))
      if (pickIdx >= 0) {
        const itemObj = requiredAt(b.outputQueue, pickIdx)
        if (
          tryInsertItem(
            game,
            p.sx,
            p.sy,
            itemObj.type,
            p.d,
            itemObj.temp ?? b.chamberTemp,
            itemObj.mat || null,
          )
        ) {
          b.outputQueue.splice(pickIdx, 1)
          anyFltSolidSent = true
        }
      }
    }
    if (anyFltSolidSent && fltSolidPorts.length > 1) b.solidPortRR = (rrS + 1) % fltSolidPorts.length
    const autoSolidPorts = openSolidPorts.filter((p) => p.filter.length === 0)
    if (autoSolidPorts.length > 0 && b.outputQueue.length > 0) {
      const unclaimedKinds = [
        ...new Set(b.outputQueue.map((it) => it.type).filter((t) => !claimedSolids.has(t))),
      ]
      for (let aIdx = 0; aIdx < autoSolidPorts.length && b.outputQueue.length > 0; aIdx++) {
        const p = requiredAt(autoSolidPorts, aIdx)
        let pickIdx = -1
        if (unclaimedKinds.length > 0) {
          const prefKind = unclaimedKinds[aIdx % unclaimedKinds.length]
          pickIdx = b.outputQueue.findIndex((it) => it.type === prefKind)
          if (pickIdx < 0) pickIdx = b.outputQueue.findIndex((it) => !claimedSolids.has(it.type))
        }
        if (pickIdx >= 0) {
          const itemObj = requiredAt(b.outputQueue, pickIdx)
          if (
            tryInsertItem(
              game,
              p.sx,
              p.sy,
              itemObj.type,
              p.d,
              itemObj.temp ?? b.chamberTemp,
              itemObj.mat || null,
            )
          ) {
            b.outputQueue.splice(pickIdx, 1)
          }
        }
      }
    }
  }
}
