import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import {
  getChamberFuelInMask,
  getChamberGasOutMask,
  getChamberSolidOutMask,
  syncLegacyChamberDirs,
} from '@/buildings/chambers'
import { getTankStats, isTank } from '@/buildings/tanks'

export function getPortFilterList(b, d) {
  if (!b || !b.portFilters || !Array.isArray(b.portFilters[d])) return []
  return b.portFilters[d].filter((k) => !!(ITEMS[k] || FLUIDS[k]))
}

export function setPortFilterList(b, d, arr) {
  if (!b) return
  if (!b.portFilters || typeof b.portFilters !== 'object') b.portFilters = {}
  const clean = [...new Set((arr || []).filter((k) => !!(ITEMS[k] || FLUIDS[k])))]
  if (clean.length === 0) delete b.portFilters[d]
  else b.portFilters[d] = clean
  if (b.solidFilter && b.solidFilter !== 'auto') b.solidFilter = 'auto'
  if (b.gasFilter && b.gasFilter !== 'auto') b.gasFilter = 'auto'
  if (b.type === 'gas_sep') {
    const m = getGasSepOutMask(b)
    let pD = -1,
      wD = -1
    for (let dd = 0; dd < 4; dd++) {
      if ((m & (1 << dd)) === 0 || isPortClosed(b, dd)) continue
      const fl = getPortFilterList(b, dd).filter((k) => FLUIDS[k]?.kind === 'gas')
      if (fl.length > 0 && pD < 0) {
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

export function togglePortFilterKey(b, d, key) {
  const cur = getPortFilterList(b, d)
  const idx = cur.indexOf(key)
  if (idx >= 0) cur.splice(idx, 1)
  else cur.push(key)
  setPortFilterList(b, d, cur)
}

export function countBuildingPortFilters(b) {
  if (!b || !b.portFilters) return 0
  let cnt = 0
  for (let d = 0; d < 4; d++) {
    if (getPortFilterList(b, d).length > 0) cnt++
  }
  return cnt
}

export function rotatePortFiltersCW(pf) {
  if (!pf || typeof pf !== 'object') return {}
  const out = {}
  for (let d = 0; d < 4; d++) {
    if (Array.isArray(pf[d]) && pf[d].length > 0) {
      out[(d + 1) % 4] = [...pf[d]]
    }
  }
  return out
}

export function setChamberPortRole(b, d, role) {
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
    setPortFilterList(
      b,
      d,
      getPortFilterList(b, d).filter((k) => !!FLUIDS[k]),
    )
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

function getTankClusterClaimedFluids(game, tankX, tankY, tankObj) {
  const claimed = new Set()
  if (!tankObj || !isTank(tankObj.type)) return claimed
  const tSt = getTankStats(game, tankX, tankY)
  const tiles = [tankObj, ...tSt.exts.map((e) => e.b)]
  for (const obj of tiles) {
    for (let d = 0; d < 4; d++) {
      if (isPortClosed(obj, d)) continue
      for (const fk of getPortFilterList(obj, d)) {
        if (FLUIDS[fk]) claimed.add(fk)
      }
    }
  }
  return claimed
}

export function isTankPortFluidAllowed(game, tankX, tankY, tankObj, portObj, outDir, fluidKey) {
  if (!tankObj || !isTank(tankObj.type)) return true
  const pObj = portObj || tankObj
  const flt = getPortFilterList(pObj, outDir).filter((k) => !!FLUIDS[k])
  if (flt.length > 0) return flt.includes(fluidKey)
  return !getTankClusterClaimedFluids(game, tankX, tankY, tankObj).has(fluidKey)
}

export function filterTankPortFluidMap(game, tankX, tankY, tankObj, portObj, outDir, rawMap) {
  if (!tankObj || !isTank(tankObj.type)) return rawMap
  const pObj = portObj || tankObj
  const flt = getPortFilterList(pObj, outDir).filter((k) => !!FLUIDS[k])
  const claimed = flt.length === 0 ? getTankClusterClaimedFluids(game, tankX, tankY, tankObj) : null
  const out = {}
  for (const [fk, fv] of Object.entries(rawMap || {})) {
    if (fv <= 1e-6) continue
    if (flt.length > 0 ? flt.includes(fk) : !claimed.has(fk)) out[fk] = fv
  }
  return out
}

export function getGasSepOutMask(b) {
  if (!b || b.type !== 'gas_sep') return 0
  if (typeof b.outMask === 'number') return b.outMask & 15
  let m = 0
  const pDir = typeof b.pureOutDir === 'number' ? b.pureOutDir : b.dir
  const wDir = typeof b.wasteOutDir === 'number' ? b.wasteOutDir : (b.dir + 1) % 4
  if (pDir >= 0 && pDir < 4) m |= 1 << pDir
  if (wDir >= 0 && wDir < 4) m |= 1 << wDir
  return m & 15
}

export function isHxFluidOpen(b, dir) {
  if (!b || b.type !== 'heat_exchanger' || dir < 0 || dir > 3) return false
  if (isPortClosed(b, dir)) return false
  return ((b.fluidClosedMask || 0) & (1 << dir)) === 0
}

export function isPortClosed(b, dir) {
  return !!(b && typeof b.closedMask === 'number' && dir >= 0 && (b.closedMask & (1 << dir)) !== 0)
}
