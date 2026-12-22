import { liquidAmount, setLiquid } from './inventory'
import { EMERGENT_RULES } from '@/data/reactions'
import { AMBIENT_TEMP, TANK_CAP_L } from '@/data/balance'
import { isChamber, isTankBuilding } from '@/buildings/guards'
import type { Building, Chamber, Container, Tank } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { applyProcessHeat, reactorCapacity } from '@/simulation/thermal/process'
import { P_ATM_ABS, cToK, kToC } from '@/data/substances'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { getSubstancePhasePointsK, resolveSubstanceId } from '@/simulation/chemistry/substances'
import { PHASE_RULES } from '@/data/phase'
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
) {
  if (!vessel || !Array.isArray(vessel.solids) || vessel.solids.length === 0) return false
  if (
    !isChamber(vessel) &&
    getLiquidTotal(targetLiqMap) + getFluidTotal(vessel.frozen ?? {}) + 2 > (vessel._capL ?? TANK_CAP_L)
  )
    return false
  const tempK = cToK(tempC)
  for (let i = 0; i < vessel.solids.length; i++) {
    const s = vessel.solids[i]
    if (!s || (!s.mat?.comp && !s.comp)) continue
    const ev = evalSolidEntity(s)
    if (tempK >= ev.meltK + 10) {
      // A cast is a discrete 2 L item. Wait for enough heat to melt all
      // constituents before removing the item, preserving its composition.
      const charge = Object.entries(ev.comp).map(([id, share]) => ({
        rule: PHASE_RULES.find((p) => p.id === id),
        volume: 2 * share,
      }))
      if (!charge.length || charge.some((c) => !c.rule)) continue
      const heat = charge.reduce((sum, c) => sum + (c.rule?.fusion ?? 0) * c.volume, 0)
      const capacity = vessel.thermal?.capacity ?? reactorCapacity(vessel, 0)
      if (heat > (tempK - ev.meltK) * capacity) continue
      vessel.solids.splice(i, 1)
      for (const { rule, volume } of charge) {
        if (!rule) continue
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
