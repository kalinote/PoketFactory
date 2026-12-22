import { AMBIENT_TEMP } from '@/data/balance'
import { isChamber } from '@/buildings/guards'
import type { Building, Chamber, Container, Tank } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { applyProcessHeat } from '@/simulation/thermal/process'
import { P_ATM_ABS, cToK, kToC } from '@/data/substances'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { getSubstancePhasePointsK, resolveSubstanceId } from '@/simulation/chemistry/substances'
import { ensureFluidsMap } from '@/simulation/fluid/properties'

const SUB_TO_LIQUID_KEY: Record<string, string> = {
  h2o: 'water',
  fe: 'molten_iron',
  cu: 'molten_copper',
  pb: 'molten_lead',
  feo: 'molten_feo',
  ch3oh: 'methanol',
}

function substanceToPoolKey(sid: string) {
  return SUB_TO_LIQUID_KEY[sid] || sid
}

export function getPipeThermalFlowFactor(pipeObj: Container | Building<'heat_exchanger'>) {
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

export function tryRemeltComposedSolids(
  vessel: Tank | Chamber,
  targetLiqMap: Amounts,
  tempC: number,
  dt: number,
) {
  if (!vessel || !Array.isArray(vessel.solids) || vessel.solids.length === 0) return false
  const tempK = cToK(tempC)
  for (let i = 0; i < vessel.solids.length; i++) {
    const s = vessel.solids[i]
    if (!s || (!s.mat && !s.comp)) continue
    const ev = evalSolidEntity(s)
    if (tempK >= ev.meltK + 10) {
      vessel.solids.splice(i, 1)
      const totalL = 2.0
      for (const [sid, w] of Object.entries(ev.comp)) {
        const addL = totalL * w
        if (addL <= 0.005) continue
        const fk = substanceToPoolKey(sid)
        if (isChamber(vessel) && fk === 'water') {
          vessel.waterInL = (vessel.waterInL || 0) + addL
        } else {
          targetLiqMap[fk] = (targetLiqMap[fk] || 0) + addL
        }
      }
      // One composed cast occupies 2 L. Use the same heat cost in either host.
      applyProcessHeat(vessel, -12000, dt)
      if (isChamber(vessel)) vessel.gasOutTemp = vessel.chamberTemp
      return true
    }
  }
  return false
}
