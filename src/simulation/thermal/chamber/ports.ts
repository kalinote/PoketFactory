import {
  getChamberHost,
  isChamberDirFuelIn,
  isChamberDirGasOut,
  isChamberDirSolidOut,
} from '@/buildings/chambers'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isChamber, isContainer } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { getPortFilterList, isTankPortFluidAllowed } from '@/buildings/ports'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import { AMBIENT_TEMP, DX, DY } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { ensureFluidsMap, getPressureTier, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { getBuildingAt, inBounds } from '@/world/grid'

import type { ChamberStep, Exits, GasOutlets, GasPort } from './context'

export function pullReactants({ game, b, chamberTiles, cStats, dt }: ChamberStep) {
  // 1. Pull reactant gases & liquid water across all connected chamber tiles (host + extensions)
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
      if (vMult > 0) {
        const nbOutDir = (d + 2) % 4
        if (nbTier === 'low') {
          for (const gk of ['o2', 'co', 'co2', 'steam', 'h2']) {
            if (
              (b.gasesIn[gk] || 0) < cStats.gasInCap &&
              (fMap[gk] || 0) > 0.5 &&
              isTankPortFluidAllowed(game, _cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, gk)
            ) {
              const take = Math.min(fMap[gk] ?? 0, cStats.gasInCap - (b.gasesIn[gk] || 0), 900 * vMult * dt)
              fMap[gk] = (fMap[gk] ?? 0) - take
              b.gasesIn[gk] = (b.gasesIn[gk] || 0) + take
              if ((nb.temp ?? AMBIENT_TEMP) > b.chamberTemp) {
                b.chamberTemp += (nb.temp - b.chamberTemp) * Math.min(0.08, take * 0.00012)
              }
              tookAny = true
            }
          }
        }
        if (
          (b.waterInL || 0) < 2.5 + cStats.extCount * 1.5 &&
          (fMap.water || 0) > 0.001 &&
          isTankPortFluidAllowed(game, _cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, 'water')
        ) {
          const feedRate = nbTier === 'high' ? 3.5 : 2.0
          const takeW = Math.min(
            fMap.water ?? 0,
            2.5 + cStats.extCount * 1.5 - (b.waterInL || 0),
            feedRate * vMult * dt,
          )
          fMap.water = (fMap.water ?? 0) - takeW
          b.waterInL = (b.waterInL || 0) + takeW
          tookAny = true
        }
        if (
          (b.ch3ohInL || 0) < 2.5 + cStats.extCount * 1.5 &&
          (fMap.ch3oh || 0) > 0.001 &&
          isTankPortFluidAllowed(game, _cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, 'ch3oh')
        ) {
          const feedRate = nbTier === 'high' ? 3.5 : 2.0
          const takeM = Math.min(
            fMap.ch3oh ?? 0,
            2.5 + cStats.extCount * 1.5 - (b.ch3ohInL || 0),
            feedRate * vMult * dt,
          )
          fMap.ch3oh = (fMap.ch3oh ?? 0) - takeM
          b.ch3ohInL = (b.ch3ohInL || 0) + takeM
          tookAny = true
        }
      }
      if (tookAny) syncLegacyFluidFields(nb)
    }
  }
}

export function collectGasOutlets({ game, b, chamberTiles }: ChamberStep): GasOutlets {
  const openGasPushPorts: GasPort[] = []
  for (const ct of chamberTiles) {
    for (const d of DIRECTIONS) {
      if (!isChamberDirGasOut(ct.obj, d)) continue
      const gx = ct.x + DX[d]
      const gy = ct.y + DY[d]
      if (!inBounds(gx, gy)) continue
      const gTarget = getBuildingAt(game, gx, gy)
      if (gTarget && (isChamber(gTarget) || gTarget.type === 'chamber_ext')) {
        const gHost = isChamber(gTarget) ? { b: gTarget } : getChamberHost(game, gx, gy)
        if (gHost && gHost.b === b) continue // never loop fluid back into own chamber
      }
      const flt = getPortFilterList(ct.obj, d).filter((k) => !!FLUIDS[k])
      openGasPushPorts.push({ d, gx, gy, filter: flt })
    }
  }
  const claimedFluidsAll = new Set<string>()
  for (const p of openGasPushPorts) {
    for (const k of p.filter) claimedFluidsAll.add(k)
  }
  const canExportGasViaPorts = (gk: string) =>
    openGasPushPorts.some((p) => p.filter.length === 0 || p.filter.includes(gk))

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
      const neighbor = getBuildingAt(game, nx, ny)
      if (isChamber(neighbor) || neighbor?.type === 'chamber_ext') continue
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
