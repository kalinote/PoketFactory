import { liquidInventory } from '@/simulation/chemistry/inventory'
import { liquidRules } from '@/data/phase'
import type { Chamber, ChamberTile } from '@/core/types/building'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import type { Reaction } from '@/data/reactions'
import { CHEMICAL_REACTIONS, EMERGENT_RULES } from '@/data/reactions'

export function getChamberFilterCandidates(host: Chamber | null, portObj: ChamberTile) {
  const solidSet = new Set<string>()
  const gasSet = new Set<string>()
  if (host) {
    const addRuleOutputs = (rule: Reaction | undefined) => {
      if (!rule) return
      const outS = rule.solidOutputs ? rule.solidOutputs : rule.primaryOutput ? [rule.primaryOutput] : []
      for (const sk of outS) if (ITEMS[sk]) solidSet.add(sk)
      if (rule.gasOutputs) {
        for (const gk of Object.keys(rule.gasOutputs)) if (FLUIDS[gk]) gasSet.add(gk)
      }
    }
    // 1. Active, pending (blocked by portWarn), or last executed reaction rule
    for (const rid of [host.activeRuleId, host.pendingRuleId, host.lastRuleId]) {
      if (rid && CHEMICAL_REACTIONS[rid]) addRuleOutputs(CHEMICAL_REACTIONS[rid])
    }
    // 2. Candidate rules matched by reactants currently inside the chamber
    const presentSolids = new Set<string>((host.solids || []).map((s) => s.type))
    const presentGases = new Set<string>()
    for (const [gk, amt] of Object.entries(host.gasesIn || {})) if (amt > 0.5) presentGases.add(gk)
    for (const [gk, amt] of Object.entries(host.gasOutBuf || {})) if (amt > 0.5) presentGases.add(gk)
    const feeds = liquidInventory(host)
    for (const [key, n] of Object.entries(feeds))
      if (n > 0.005) {
        const phase = liquidRules.get(key)
        if (phase) gasSet.add(phase.gas)
      }
    for (const rule of EMERGENT_RULES) {
      if (rule.liquidInputs) {
        if (Object.keys(rule.liquidInputs).every((k) => (feeds[k] ?? 0) > 0.005)) addRuleOutputs(rule)
        continue
      }
      const sKeys = rule.solidInputs ? Object.keys(rule.solidInputs) : []
      const gKeys = rule.gasInputs ? Object.keys(rule.gasInputs) : []
      const solidsOk = sKeys.length === 0 || sKeys.every((sk) => presentSolids.has(sk))
      if (!solidsOk) continue
      if (gKeys.length > 0) {
        const gasesOk = gKeys.every((gk) => presentGases.has(gk))
        // Non-coal solid feedstocks (ores/intermediates) also preview their reaction outputs as soon as solid enters
        const isNonCoalSolidOnly =
          sKeys.length > 0 && sKeys.some((sk) => sk !== 'coal') && presentGases.size === 0
        if (gasesOk || isNonCoalSolidOnly) addRuleOutputs(rule)
      } else if (sKeys.length > 0) {
        addRuleOutputs(rule)
      }
    }
    // 3. Currently buffered outputs waiting to leave
    for (const q of host.outputQueue || []) {
      if (q && q.type && ITEMS[q.type]) solidSet.add(q.type)
    }
    for (const [gk, amt] of Object.entries(host.gasOutBuf || {})) {
      if (amt > 0.01 && FLUIDS[gk]) gasSet.add(gk)
    }
    if (
      host.type === 'furnace' &&
      ((host.burnTimer || 0) > 0 || (host.burnEnabled !== false && presentSolids.has('coal')))
    ) {
      gasSet.add('co2')
    }
  }
  // 4. Always retain currently configured filters so player can inspect or clear them
  if (portObj && portObj.solidFilter && portObj.solidFilter !== 'auto' && ITEMS[portObj.solidFilter]) {
    solidSet.add(portObj.solidFilter)
  }
  if (portObj && portObj.gasFilter && portObj.gasFilter !== 'auto' && FLUIDS[portObj.gasFilter]) {
    gasSet.add(portObj.gasFilter)
  }
  return { solids: [...solidSet], gases: [...gasSet] }
}
