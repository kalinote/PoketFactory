import { isTankBuilding } from '@/buildings/guards'
import type { Container } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { reservedGas } from '../thermal/process'
import { vessels } from '@/data/vessels'
import { FLUIDS } from '@/data/fluids'
import {
  ensureFluidsMap,
  getFluidCap,
  getFluidMapKind,
  getFluidTotal,
  getGasTotal,
  getLiquidTotal,
  getMaxBarForType,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'

export function phaseCapacity(target: Container, kind: 'liquid' | 'gas') {
  const tank = isTankBuilding(target)
  const cap = (tank && target._capL) || getFluidCap(target.type)
  const blocked = getFluidTotal(target.frozen ?? {}) + getLiquidTotal(target.held ?? {})
  if (kind === 'liquid') return Math.max(0, cap - blocked)
  const maxBar = (tank && target._maxBar) || getMaxBarForType(target.type)
  const head = Math.max(
    tank ? vessels[target.type].minHeadspaceL : 0,
    cap - blocked - getLiquidTotal(target.fluids),
  )
  return Math.max(0, head * (maxBar + 1) - getGasTotal(target.held ?? {}) - (tank ? reservedGas(target) : 0))
}

export function mixFluidMapInto(target: Container, srcMap: Amounts, totalSend: number, addTemp: number) {
  if (totalSend <= 1e-6) return 0
  const srcKind = getFluidMapKind(srcMap)
  if (!srcKind) return 0
  const tMap = ensureFluidsMap(target)
  const targetIsTank = isTankBuilding(target)
  if (!targetIsTank) {
    const tKind = getFluidMapKind(tMap)
    if (tKind && tKind !== srcKind) return 0
  }
  // Reject accidental cross-phase transfer before debiting either side.
  if (Object.keys(srcMap).some((k) => srcMap[k] && FLUIDS[k]?.kind !== srcKind)) return 0
  const cap = phaseCapacity(target, srcKind)
  const curPhaseTot = srcKind === 'gas' ? getGasTotal(tMap) : getLiquidTotal(tMap)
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
      (getLiquidTotal(tMap) + getFluidTotal(target.frozen ?? {})) * 800 +
      getGasTotal(tMap) * 1.2 +
      (target.solids ? target.solids.length * 150 : 0)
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
