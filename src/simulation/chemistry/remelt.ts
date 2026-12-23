import { retainedVolume } from '@/simulation/fluid/solids'
import { liquidAmount, setLiquid } from './inventory'
import { EMERGENT_RULES } from '@/data/reactions'
import { AMBIENT_TEMP, CAST_MOLDS, TANK_CAP_L } from '@/data/balance'
import { isChamber, isTankBuilding } from '@/buildings/guards'
import type { Building, Chamber, Container, Tank } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { applyProcessHeat, reactorCapacity } from '@/simulation/thermal/process'
import { P_ATM_ABS, cToK, kToC } from '@/data/substances'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { getSubstancePhasePointsK, resolveSubstanceId } from '@/simulation/chemistry/substances'
import { fusionCharge } from '../thermal/fusion'
import { chambers } from '@/data/vessels'
import { ensureFluidsMap, getLiquidTotal, getFluidTotal } from '@/simulation/fluid/properties'

export function getPipeThermalFlowFactor(pipeObj: Container | Building<'heat_exchanger'>) {
  if (pipeObj?.frozen && !isTankBuilding(pipeObj)) {
    pipeObj.solidifiedWarn = true
    return 0.08
  }
  if (!pipeObj || !pipeObj.fluidType) {
    if (pipeObj) pipeObj.solidifiedWarn = false
    return 1.0
  }
  const fMap = ensureFluidsMap(pipeObj)
  const tK = cToK(pipeObj.temp ?? AMBIENT_TEMP)
  const pAbs = P_ATM_ABS + (pipeObj.pressure || 0)
  let semiSolid = false
  for (const [k, v] of Object.entries(fMap)) {
    if (v <= 0.01) continue
    const sid = resolveSubstanceId(k)
    if (!sid) continue
    const ptsK = getSubstancePhasePointsK(sid, pAbs)
    const meltC = kToC(ptsK.meltK)
    // High-melt molten liquids (>=300°C) keep an 80K mushy-zone margin; other substances turn sluggish below meltK
    const thresholdK = meltC >= 300 ? ptsK.meltK - 80 : ptsK.meltK
    if (tK < thresholdK) {
      semiSolid = true
      break
    }
  }
  if (semiSolid) {
    pipeObj.solidifiedWarn = true
    return 0.08
  }
  pipeObj.solidifiedWarn = false
  return 1.0
}

const liquidReagents = new Set(EMERGENT_RULES.flatMap((r) => Object.keys(r.liquidInputs ?? {})))
export function tryRemeltComposedSolids(
  vessel: Tank | Chamber,
  targetLiqMap: Amounts,
  tempC: number,
  dt: number,
  limits?: { liquidInCap: number; liquidOutCap: number },
) {
  if (!vessel || !Array.isArray(vessel.solids) || vessel.solids.length === 0) return false
  const tempK = cToK(tempC)
  for (let i = 0; i < vessel.solids.length; i++) {
    const s = vessel.solids[i]
    if (!s || (!s.mat?.comp && !s.comp)) continue
    const ev = evalSolidEntity(s)
    if (tempK >= ev.meltK + 10) {
      // Remelting a discrete item is atomic. Check every compartment
      // before taking the charge, including the reactive liquid slots.
      const mould = CAST_MOLDS.find((m) => m.id === ev.form)
      const charge = mould && fusionCharge(ev.comp, mould.needL)
      if (!charge) continue
      const { heat, parts } = charge
      if (isChamber(vessel)) {
        const spec = chambers[vessel.type]
        const maxFeed = limits?.liquidInCap ?? spec.liquidInL
        const maxOutput = limits?.liquidOutCap ?? spec.liquidOutL
        let needed = 0
        let blocked = false
        for (const { rule, volume } of parts) {
          if (liquidReagents.has(rule.liquid))
            blocked ||= liquidAmount(vessel, rule.liquid) + volume > maxFeed + 1e-8
          else needed += volume
        }
        if (blocked || (needed > 0 && getFluidTotal(targetLiqMap) + needed > maxOutput + 1e-8)) {
          if (vessel.thermal) vessel.thermal.limit = 'output'
          continue
        }
      } else if (
        getLiquidTotal(targetLiqMap) + retainedVolume(vessel.frozen) + mould.needL >
        (vessel._capL ?? TANK_CAP_L) + 1e-8
      ) {
        if (vessel.thermal) vessel.thermal.limit = 'output'
        continue
      }
      const capacity = vessel.thermal?.capacity ?? reactorCapacity(vessel, 0)
      if (heat > (tempK - ev.meltK) * capacity) continue
      vessel.solids.splice(i, 1)
      for (const { rule, volume } of parts) {
        const fk = rule.liquid
        if (isChamber(vessel) && liquidReagents.has(fk))
          setLiquid(vessel, fk, liquidAmount(vessel, fk) + volume)
        else targetLiqMap[fk] = (targetLiqMap[fk] ?? 0) + volume
      }
      applyProcessHeat(vessel, -heat, dt, 'phase')
      if (!isChamber(vessel)) vessel.lastPhaseEvent = '铸件熔化'
      if (isChamber(vessel)) vessel.gasOutTemp = vessel.chamberTemp
      return true
    }
  }
  return false
}
