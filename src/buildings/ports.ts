import {
  getChamberFuelInMask,
  getChamberGasOutMask,
  getChamberSolidOutMask,
  syncLegacyChamberDirs,
} from '@/buildings/chambers'
import { isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { getTankExtensions } from '@/buildings/tanks'
import { DIRECTIONS } from '@/core/directions'
import type { Building, ChamberTile, Tank } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { FLUIDS, isFluidId } from '@/data/fluids'
import { getGasTotal, getLiquidTotal, getPhaseSubMap } from '@/simulation/fluid/properties'
import { ITEMS, isItemId } from '@/data/items'

export function getPortFilterList(b: Building, d: number) {
  if (!b || !b.portFilters || !Array.isArray(b.portFilters[d])) return []
  return b.portFilters[d].filter((k) => isItemId(k) || isFluidId(k))
}

export function setPortFilterList(b: Building, d: number, arr: string[]) {
  if (!b) return
  if (!b.portFilters || typeof b.portFilters !== 'object') b.portFilters = {}
  const clean = [...new Set((arr || []).filter((k) => isItemId(k) || isFluidId(k)))]
  if (clean.length === 0) delete b.portFilters[d]
  else b.portFilters[d] = clean
  if ('solidFilter' in b && b.solidFilter && b.solidFilter !== 'auto') b.solidFilter = 'auto'
  if ('gasFilter' in b && b.gasFilter && b.gasFilter !== 'auto') b.gasFilter = 'auto'
  if (b.type === 'gas_sep') {
    const m = getGasSepOutMask(b)
    let pD = -1,
      wD = -1
    for (const dd of DIRECTIONS) {
      if ((m & (1 << dd)) === 0 || isPortClosed(b, dd)) continue
      const fl = getPortFilterList(b, dd).filter((k) => FLUIDS[k]?.kind === 'gas')
      if (fl[0] && pD < 0) {
        pD = dd
        b.targetGas = fl[0]
      } else if (fl.length === 0 && wD < 0) {
        wD = dd
      }
    }
    b.pureOutDir = pD
    b.wasteOutDir = wD
  }
}

export function togglePortFilterKey(b: Building, d: number, key: string) {
  if (!isItemId(key) && !isFluidId(key)) return
  const cur = getPortFilterList(b, d)
  const idx = cur.indexOf(key)
  if (idx >= 0) cur.splice(idx, 1)
  else cur.push(key)
  setPortFilterList(b, d, cur)
}

export function countBuildingPortFilters(b: Building) {
  if (!b || !b.portFilters) return 0
  let cnt = 0
  for (const d of DIRECTIONS) {
    if (getPortFilterList(b, d).length > 0) cnt++
  }
  return cnt
}

export function setChamberPortRole(b: ChamberTile, d: number, role: string) {
  const bit = 1 << d
  b.solidOutMask = getChamberSolidOutMask(b) & ~bit
  b.gasOutMask = getChamberGasOutMask(b) & ~bit
  b.fuelInMask = getChamberFuelInMask(b) & ~bit
  b.closedMask = (b.closedMask || 0) & ~bit
  if (role === 'solid') {
    b.solidOutMask |= bit
    setPortFilterList(
      b,
      d,
      getPortFilterList(b, d).filter((k) => !!ITEMS[k]),
    )
  } else if (role === 'gas') {
    b.gasOutMask |= bit
    setPortFilterList(b, d, getPortFilterList(b, d).filter(isFluidId))
  } else if (role === 'fuel') {
    b.fuelInMask |= bit
    setPortFilterList(b, d, [])
  } else if (role === 'closed') {
    b.closedMask |= bit
    setPortFilterList(b, d, [])
  } else {
    setPortFilterList(b, d, [])
  }
  syncLegacyChamberDirs(b)
}

function getTankClusterClaimedFluids(game: GameState, tankX: number, tankY: number, tankObj: Building) {
  const claimed = new Set<string>()
  if (!tankObj || !isTankBuilding(tankObj)) return claimed
  const tiles = [tankObj, ...getTankExtensions(game, tankX, tankY).map((e) => e.b)]
  for (const obj of tiles) {
    for (const d of DIRECTIONS) {
      if (isPortClosed(obj, d)) continue
      for (const fk of getPortFilterList(obj, d)) {
        if (FLUIDS[fk]) claimed.add(fk)
      }
    }
  }
  return claimed
}

// A whitelist is an explicit intake. Unfiltered ports sample the exposed
// phase, including on tank extension tiles. Single-phase tanks use either port.
function exposedPhase(tank: Tank, port: Building, dir: number) {
  if (!getGasTotal(tank.fluids) || !getLiquidTotal(tank.fluids)) return null
  return 'topPortMask' in port && port.topPortMask & (1 << dir) ? 'gas' : 'liquid'
}

export function isTankPortFluidAllowed(
  game: GameState,
  tankX: number,
  tankY: number,
  tankObj: Building,
  portObj: Building | null,
  outDir: number,
  fluidKey: string,
) {
  if (!tankObj || !isTankBuilding(tankObj)) return true
  const pObj = portObj || tankObj
  const flt = getPortFilterList(pObj, outDir).filter(isFluidId)
  if (!isFluidId(fluidKey)) return false
  if (flt.length > 0) return flt.includes(fluidKey)
  const kind = exposedPhase(tankObj, pObj, outDir)
  if (kind && FLUIDS[fluidKey].kind !== kind) return false
  return !getTankClusterClaimedFluids(game, tankX, tankY, tankObj).has(fluidKey)
}

export function filterTankPortFluidMap(
  game: GameState,
  tankX: number,
  tankY: number,
  tankObj: Building,
  portObj: Building | null,
  outDir: number,
  rawMap: Amounts,
) {
  if (!tankObj || !isTankBuilding(tankObj)) return rawMap
  const pObj = portObj || tankObj
  const flt = getPortFilterList(pObj, outDir).filter(isFluidId)
  const claimed = flt.length === 0 ? getTankClusterClaimedFluids(game, tankX, tankY, tankObj) : null
  const kind = exposedPhase(tankObj, pObj, outDir)
  const out: Amounts = {}
  for (const [fk, fv] of Object.entries(rawMap || {})) {
    if (fv <= 1e-6 || !isFluidId(fk)) continue
    if (flt.length > 0 ? flt.includes(fk) : !claimed?.has(fk)) out[fk] = fv
  }
  if (kind && (!flt.length || Object.keys(out).some((k) => FLUIDS[k]?.kind === kind)))
    return getPhaseSubMap(out, kind)
  return out
}

export function getGasSepOutMask(b: Building) {
  if (!b || b.type !== 'gas_sep') return 0
  if (typeof b.outMask === 'number') return b.outMask & 15
  let m = 0
  const pDir = typeof b.pureOutDir === 'number' ? b.pureOutDir : b.dir
  const wDir = typeof b.wasteOutDir === 'number' ? b.wasteOutDir : (b.dir + 1) % 4
  if (pDir >= 0 && pDir < 4) m |= 1 << pDir
  if (wDir >= 0 && wDir < 4) m |= 1 << wDir
  return m & 15
}

export function isHxFluidOpen(b: Building, dir: number) {
  if (!b || b.type !== 'heat_exchanger' || dir < 0 || dir > 3) return false
  if (isPortClosed(b, dir)) return false
  return ((b.fluidClosedMask || 0) & (1 << dir)) === 0
}
