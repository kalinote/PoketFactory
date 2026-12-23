import { retainedHeat, retainedVolume } from '@/simulation/fluid/solids'
import { mixedTemperature, mixtureCapacity } from '../thermal/physics'
import { isTankBuilding } from '@/buildings/guards'
import type { Container } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { reservedGas, solidCapacity } from '../thermal/process'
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
  const blocked = retainedVolume(target.frozen) + getLiquidTotal(target.held ?? {})
  if (kind === 'liquid') return Math.max(0, cap - blocked)
  const maxBar = (tank && target._maxBar) || getMaxBarForType(target.type)
  const head = Math.max(
    tank ? vessels[target.type].minHeadspaceL : 0,
    cap - blocked - getLiquidTotal(target.fluids),
  )
  return Math.max(0, head * (maxBar + 1) - getGasTotal(target.held ?? {}) - (tank ? reservedGas(target) : 0))
}

export function mixFluidMapInto(
  target: Container,
  srcMap: Amounts,
  totalSend: number,
  addTemp: number,
  preview = false,
) {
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
  const srcTot = getFluidTotal(srcMap)
  const actual = Math.min(room, totalSend, srcTot)
  if (actual <= 1e-6 || tMap === srcMap) return 0
  if (preview) return actual
  const frac = actual / srcTot
  // Contact with a stable wall is handled by conduction. Mix only the
  // admitted parcel with the retained stock and any suspended solids.
  const retained =
    retainedHeat(target.frozen) +
    mixtureCapacity(target.held) +
    (targetIsTank ? target.solids.reduce((n, s) => n + solidCapacity(s.type), 0) : 0)
  target.temp = mixedTemperature(target.temp, tMap, addTemp, srcMap, frac, retained)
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
  }
  syncLegacyFluidFields(target)
  return actual
}
