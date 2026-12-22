import { AMBIENT_TEMP, GAS_R, P_ATM_BAR } from '@/data/balance'
import { getSubstancePhasePointsK, resolveSubstanceId } from './substances'
import { ITEMS } from '@/data/items'

export function getSubstancePhasePoints(itemKey: string, gaugeBar = 0) {
  const id = resolveSubstanceId(itemKey)
  if (id) {
    const points = getSubstancePhasePointsK(id, P_ATM_BAR + gaugeBar)
    const deg = (k: number) => +(k - 273.15).toFixed(6)
    return {
      meltC: points.sublimeK ? null : deg(points.meltK),
      boilC: points.sublimeK ? null : deg(points.boilK),
      sublimeC: points.sublimeK ? deg(points.sublimeK) : null,
      decompC: points.decompK ? deg(points.decompK) : null,
    }
  }
  // Composite products without a single constituent have a nominal design limit.
  const def = ITEMS[itemKey]
  if (!def) return { meltC: null, boilC: null, sublimeC: null, decompC: null }
  const pAbs = Math.max(0.05, P_ATM_BAR + (Number(gaugeBar) || 0))
  if (def.sublimes) {
    return { meltC: null, boilC: null, sublimeC: def.sublimeC ?? null, decompC: null }
  }
  const meltC =
    typeof def.meltC === 'number' ? def.meltC + (def.meltSlopeBar || 0) * (pAbs - P_ATM_BAR) : null
  let boilC = null
  if (typeof def.boilC === 'number') {
    if (def.dHvap && Math.abs(pAbs - P_ATM_BAR) > 1e-4) {
      const tb0K = def.boilC + 273.15
      const invTb = 1 / tb0K - (GAS_R / def.dHvap) * Math.log(pAbs / P_ATM_BAR)
      boilC = 1 / Math.max(1e-5, invTb) - 273.15
    } else {
      boilC = def.boilC
    }
  }
  return { meltC, boilC, sublimeC: null, decompC: def.decompC || null }
}

export function getMatterState(itemKey: string, tempC = AMBIENT_TEMP, gaugeBar = 0) {
  const def = ITEMS[itemKey]
  if (!def) return { id: 'solid', name: '固态', color: '#94a3b8' }
  const pts = getSubstancePhasePoints(itemKey, gaugeBar)
  if (pts.sublimeC !== null && tempC >= pts.sublimeC) return { id: 'gas', name: '气态', color: '#38bdf8' }
  if (pts.boilC !== null && tempC >= pts.boilC) return { id: 'gas', name: '气态', color: '#38bdf8' }
  if (pts.meltC !== null && tempC >= pts.meltC) return { id: 'liquid', name: '液态', color: '#fb923c' }
  return { id: 'solid', name: '固态', color: '#94a3b8' }
}
