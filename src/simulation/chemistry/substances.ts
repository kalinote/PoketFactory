import type { Amounts } from '@/core/types/material'
import { AMBIENT_TEMP, GAS_R } from '@/data/balance'
import { AMBIENT_K, P_ATM_ABS, SUBSTANCES, resolveSubstanceId, cToK } from '@/data/substances'
export { resolveSubstanceId }
// Real-time Kelvin phase points at absolute pressure pAbsBar
export function getSubstancePhasePointsK(key: string, pAbsBar = P_ATM_ABS) {
  const sid = resolveSubstanceId(key)
  const def = sid ? SUBSTANCES[sid] : null
  const pAbs = Math.max(0.05, Number(pAbsBar) || P_ATM_ABS)
  if (!def) return { meltK: NaN, boilK: NaN, sublimeK: null, decompK: null, pAbs }
  if (def.sublimes && def.sublimeK !== undefined) {
    return {
      meltK: def.sublimeK,
      boilK: def.boilK || def.sublimeK,
      sublimeK: def.sublimeK,
      decompK: null,
      pAbs,
    }
  }
  const meltK = def.meltK + (def.meltSlope || 0) * (pAbs - P_ATM_ABS)
  let boilK = def.boilK
  if (def.tripleCurve && def.triplePBar) {
    boilK =
      pAbs < def.triplePBar
        ? def.boilK + def.tripleCurve.below * Math.log(pAbs / P_ATM_ABS)
        : def.meltK + def.tripleCurve.above * Math.log(pAbs / def.triplePBar)
  } else if (def.dHvap && def.boilK > 10) {
    const invT = 1 / def.boilK - (GAS_R / def.dHvap) * Math.log(pAbs / P_ATM_ABS)
    if (invT > 1e-6) boilK = Math.max(meltK + 1, Math.min(6000, 1 / invT))
  }
  return { meltK, boilK, sublimeK: null, decompK: def.decompK || null, pAbs }
}

// Real-time physical phase purely from (substance, tempK, pAbsBar)
export function getSubstancePhase(key: string, tempK = AMBIENT_K, pAbsBar = P_ATM_ABS) {
  const sid = resolveSubstanceId(key)
  const def = sid ? SUBSTANCES[sid] : null
  if (!def || !sid) return 'unknown'
  const pts = getSubstancePhasePointsK(sid, pAbsBar)
  if (pts.sublimeK !== null) return tempK >= pts.sublimeK ? 'gas' : 'solid'
  if (def.critical && pts.pAbs >= def.critical.bar && tempK >= cToK(def.critical.tempC))
    return 'supercritical'
  if (def.triplePBar && pts.pAbs < def.triplePBar) return tempK < pts.boilK ? 'solid' : 'gas'
  if (def.critical && tempK >= cToK(def.critical.tempC)) return 'gas'
  if (tempK < pts.meltK) return 'solid'
  if (!def.boilK) return def.liquid ? 'liquid' : def.gas ? 'gas' : 'solid'
  if (tempK >= pts.boilK) return 'gas'
  return 'liquid'
}

export function getSubstancePhaseAtC(key: string, tempC = AMBIENT_TEMP, gaugeBar = 0) {
  return getSubstancePhase(key, cToK(tempC), P_ATM_ABS + (Number(gaugeBar) || 0))
}

// Normalize any composition map to canonical sorted substance weights summing to 1.0
export function normalizeComp(rawComp: Amounts) {
  const acc: Amounts = {}
  let tot = 0
  for (const [k, v] of Object.entries(rawComp || {})) {
    const nv = Number(v) || 0
    if (!Number.isFinite(nv) || nv <= 1e-4) continue
    const sid = resolveSubstanceId(k)
    if (!sid) continue
    acc[sid] = (acc[sid] || 0) + nv
    tot += nv
  }
  if (tot <= 1e-6) return { fe: 1 }
  const out: Amounts = {}
  // The save palette stores whole percentages. Apportion the remainder
  // once, so a trace constituent cannot turn a 2 L casting into 2.02 L.
  const parts = Object.entries(acc).map(([id, n]) => {
    const pct = (n / tot) * 100
    return { id, units: Math.floor(pct), remainder: pct - Math.floor(pct) }
  })
  let left = 100 - parts.reduce((sum, p) => sum + p.units, 0)
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  parts.sort((a, b) => b.remainder - a.remainder || byId(a, b))
  for (const part of parts) {
    if (left <= 0) break
    part.units++
    left--
  }
  parts.sort((a, b) => b.units - a.units || byId(a, b))
  for (const part of parts) if (part.units > 0) out[part.id] = part.units / 100
  return out
}

export function compSignature(comp: Amounts) {
  const norm = normalizeComp(comp)
  return Object.entries(norm)
    .map(([k, v]) => `${k}:${Math.round(v * 100)}`)
    .join('+')
}
