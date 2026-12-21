import type { Amounts } from '@/core/types/material'
import { AMBIENT_TEMP } from '@/data/balance'
import { AMBIENT_K, P_ATM_ABS, SUBSTANCES, SUBSTANCE_ALIASES, cToK } from '@/data/substances'

export function resolveSubstanceId(key: string) {
  if (!key) return null
  if (SUBSTANCES[key]) return key
  return SUBSTANCE_ALIASES[key] || null
}

// Real-time Kelvin phase points at absolute pressure pAbsBar
export function getSubstancePhasePointsK(key: string, pAbsBar = P_ATM_ABS) {
  const sid = resolveSubstanceId(key)
  const def = sid ? SUBSTANCES[sid] : null
  const pAbs = Math.max(0.05, Number(pAbsBar) || P_ATM_ABS)
  if (!def) return { meltK: 273.15, boilK: 373.15, sublimeK: null, decompK: null, pAbs }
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
  if (sid === 'co2') {
    boilK =
      pAbs < (def.triplePBar || 5.18)
        ? 194.65 + 18 * Math.log(Math.max(0.1, pAbs))
        : 216.58 + 31 * Math.log(pAbs / 5.18)
  } else if (def.dHvap && def.boilK > 10) {
    const R = 8.31446
    const invT = 1 / def.boilK - (R / def.dHvap) * Math.log(pAbs / P_ATM_ABS)
    if (invT > 1e-6) boilK = Math.max(meltK + 1, Math.min(6000, 1 / invT))
  }
  return { meltK, boilK, sublimeK: null, decompK: def.decompK || null, pAbs }
}

// Real-time physical phase purely from (substance, tempK, pAbsBar)
export function getSubstancePhase(key: string, tempK = AMBIENT_K, pAbsBar = P_ATM_ABS) {
  const sid = resolveSubstanceId(key)
  const def = sid ? SUBSTANCES[sid] : null
  if (!def || !sid) return 'liquid'
  const pts = getSubstancePhasePointsK(sid, pAbsBar)
  if (pts.sublimeK !== null) return tempK >= pts.sublimeK ? 'gas' : 'solid'
  if (sid === 'co2') {
    if (pts.pAbs >= (def.triplePBar || 5.18)) {
      if (tempK < pts.meltK) return 'solid'
      if (tempK <= pts.boilK) return 'liquid'
      return pts.pAbs >= 73.8 && tempK >= 304.13 ? 'supercritical' : 'gas'
    }
    return tempK < pts.boilK ? 'solid' : 'gas'
  }
  if (tempK < pts.meltK) return 'solid'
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
    if (nv <= 1e-4) continue
    const sid = resolveSubstanceId(k)
    if (!sid) continue
    acc[sid] = (acc[sid] || 0) + nv
    tot += nv
  }
  if (tot <= 1e-6) return { fe: 1 }
  const out: Amounts = {}
  const sorted = Object.entries(acc).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  let sum = 0
  for (let i = 0; i < sorted.length; i++) {
    const [sid, val] = sorted[i]
    const w = i === sorted.length - 1 ? +Math.max(0.01, 1 - sum).toFixed(2) : +(val / tot).toFixed(2)
    if (w > 0) {
      out[sid] = w
      sum += w
    }
  }
  return out
}

export function compSignature(comp: Amounts) {
  const norm = normalizeComp(comp)
  return Object.entries(norm)
    .map(([k, v]) => `${k}:${Math.round(v * 100)}`)
    .join('+')
}
