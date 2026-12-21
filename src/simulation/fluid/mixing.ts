import { isTankBuilding } from '@/buildings/guards'
import type { Container } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { TANK_CAP_L } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import {
  ensureFluidsMap,
  getFluidCap,
  getFluidMapKind,
  getFluidTotal,
  getGasCapSL,
  getGasTotal,
  getLiquidTotal,
  getMaxBarForType,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'

export function mixFluidMapInto(target: Container, srcMap: Amounts, totalSend: number, addTemp: number) {
  if (totalSend <= 1e-6) return 0
  const srcKind = getFluidMapKind(srcMap)
  if (!srcKind) return 0
  const tMap = ensureFluidsMap(target)
  const targetIsTank = isTankBuilding(target)
  if (!targetIsTank) {
    const tKind = getFluidMapKind(tMap)
    if (tKind && tKind !== srcKind) {
      // Hot gas (>=120°C) flashes microscopic trace condensed water (<=0.05L) in a pipe back into steam, preventing invisible liquid-lock!
      if (
        srcKind === 'gas' &&
        tKind === 'liquid' &&
        addTemp >= 120 &&
        (tMap.water || 0) > 0 &&
        getFluidTotal(tMap) <= 0.05
      ) {
        const traceSteam = (tMap.water || 0) * 1358.7
        for (const k of Object.keys(tMap)) delete tMap[k]
        if (traceSteam > 0.01) tMap.steam = traceSteam
        target.temp = Math.max(105, addTemp * 0.5)
        syncLegacyFluidFields(target)
      } else {
        return 0
      }
    }
  }

  let cap, curPhaseTot
  if (targetIsTank) {
    const dynCapL = target._capL || TANK_CAP_L
    const dynMaxBar = target._maxBar || getMaxBarForType(target.type)
    const liqNow = getLiquidTotal(tMap)
    if (srcKind === 'liquid') {
      cap = dynCapL
      curPhaseTot = liqNow
    } else {
      const headFrac = Math.max(0.1, 1 - liqNow / dynCapL)
      cap = Math.max(120, dynCapL * (dynMaxBar + 1) * headFrac)
      curPhaseTot = getGasTotal(tMap)
    }
  } else {
    cap = srcKind === 'gas' ? getGasCapSL(target.type) : getFluidCap(target.type)
    curPhaseTot = getFluidTotal(tMap)
  }

  const room = Math.max(0, cap - curPhaseTot)
  const actual = Math.min(room, totalSend)
  if (actual <= 1e-6) return 0

  const srcTot = getFluidTotal(srcMap)
  if (srcTot <= 1e-6) return 0
  const frac = actual / srcTot
  for (const [k, v] of Object.entries(srcMap)) {
    if (v > 0 && FLUIDS[k] && FLUIDS[k].kind === srcKind) {
      tMap[k] = (tMap[k] || 0) + v * frac
    }
  }
  if (targetIsTank) {
    if (srcKind === 'gas') {
      const newGasTot = getGasTotal(tMap)
      if (newGasTot > 0.01) {
        const keepRatio = Math.max(0, (newGasTot - actual) / newGasTot)
        target.gasMix = (target.gasMix || 0) * keepRatio
      }
    }
    const wCur =
      getLiquidTotal(tMap) * 800 + getGasTotal(tMap) * 1.2 + (target.solids ? target.solids.length * 150 : 0)
    const wAdd = actual * (srcKind === 'liquid' ? 800 : 1.2)
    const prevW = Math.max(1, wCur - wAdd)
    target.temp = (prevW * (target.temp ?? addTemp) + wAdd * addTemp) / (prevW + wAdd)
  } else {
    const newTot = curPhaseTot + actual
    target.temp = (curPhaseTot * (target.temp ?? addTemp) + actual * addTemp) / newTot
  }
  syncLegacyFluidFields(target)
  return actual
}
