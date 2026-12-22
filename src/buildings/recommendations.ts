import { liquidInventory } from '@/simulation/chemistry/inventory'
import { liquidRules } from '@/data/phase'
import { getChamberHost } from '@/buildings/chambers'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { storageItemKey } from '@/buildings/items'
import { getTankHost } from '@/buildings/tanks'
import { DIRECTIONS } from '@/core/directions'
import type { Building, Chamber, Tank } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import type { Reaction } from '@/data/reactions'
import { CHEMICAL_REACTIONS, EMERGENT_RULES } from '@/data/reactions'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { getBuildingAt, inBounds } from '@/world/grid'

export type FilterScope = 'solid' | 'gas' | 'fluid' | 'tank_bottom'
export function getSmartRecommendedKeys(
  game: GameState,
  x: number,
  y: number,
  b: Building,
  filterScope: FilterScope,
) {
  const rec: string[] = []
  const scopeAllows = (k: string) => {
    if (!k) return false
    if (filterScope === 'solid') return !!ITEMS[k]
    if (filterScope === 'gas') return !!(FLUIDS[k] && FLUIDS[k].kind === 'gas')
    if (filterScope === 'fluid') return !!FLUIDS[k]
    if (filterScope === 'tank_bottom') return !!(FLUIDS[k] || ITEMS[k])
    return false
  }
  const add = (k: string) => {
    if (scopeAllows(k) && !rec.includes(k)) rec.push(k)
  }
  const addRuleSubstances = (rule: Reaction | undefined) => {
    if (!rule) return
    if (rule.solidInputs) Object.keys(rule.solidInputs).forEach(add)
    if (rule.solidOutputs) rule.solidOutputs.forEach(add)
    if (rule.primaryOutput) add(rule.primaryOutput)
    if (rule.gasInputs) Object.keys(rule.gasInputs).forEach(add)
    if (rule.gasOutputs) Object.keys(rule.gasOutputs).forEach(add)
    if (rule.liquidInputs) Object.keys(rule.liquidInputs).forEach(add)
    if (rule.liquidOutputs) Object.keys(rule.liquidOutputs).forEach(add)
  }
  const addChamberEquations = (ch: Chamber) => {
    if (!ch) return
    let matchedAny = false
    for (const rid of [ch.activeRuleId, ch.pendingRuleId, ch.lastRuleId]) {
      if (rid && CHEMICAL_REACTIONS[rid]) {
        addRuleSubstances(CHEMICAL_REACTIONS[rid])
        matchedAny = true
      }
    }
    const curS = new Set<string>((ch.solids || []).map((s) => s.type))
    const curG = new Set<string>()
    for (const [k, v] of Object.entries(ch.gasesIn || {})) if (v > 0.5) curG.add(k)
    for (const [k, v] of Object.entries(ch.gasOutBuf || {})) if (v > 0.05) curG.add(k)
    const feeds = liquidInventory(ch)
    for (const [key, n] of Object.entries(feeds))
      if (n > 0.005) {
        add(key)
        const phase = liquidRules.get(key)
        if (phase) add(phase.gas)
      }
    for (const rule of EMERGENT_RULES) {
      const sHit = rule.solidInputs && Object.keys(rule.solidInputs).some((k) => curS.has(k))
      const gHit = rule.gasInputs && Object.keys(rule.gasInputs).some((k) => curG.has(k))
      const lHit = rule.liquidInputs && Object.keys(rule.liquidInputs).some((k) => (feeds[k] ?? 0) > 0.005)
      if (sHit || gHit || lHit) {
        addRuleSubstances(rule)
        matchedAny = true
      }
    }
    for (const it of ch.outputQueue || []) add(it.type)
    for (const it of ch.solids || []) add(it.type)
    for (const [k, v] of Object.entries(ch.gasOutBuf || {})) if (v > 0.01) add(k)
    for (const [k, v] of Object.entries(ch.liqOutBuf || {})) if (v > 0.005) add(k)
    for (const [k, v] of Object.entries(ch.gasesIn || {})) if (v > 0.5) add(k)
    if (ch.type === 'furnace') add('co2')
    if (!matchedAny && rec.length === 0) {
      for (const rule of EMERGENT_RULES) {
        addRuleSubstances(rule)
      }
    }
  }
  const addTankEquations = (tk: Tank) => {
    if (!tk) return
    let matchedAny = false
    for (const rid of [tk.activeRuleId, tk.lastRuleId]) {
      if (rid && CHEMICAL_REACTIONS[rid]) {
        addRuleSubstances(CHEMICAL_REACTIONS[rid])
        matchedAny = true
      }
    }
    const fm = tk.fluids || {}
    const curF = new Set(
      Object.entries(fm)
        .filter(([, v]) => v > 0.01)
        .map(([k]) => k),
    )
    const curS = new Set<string>((tk.solids || []).map((s) => s.type))
    for (const rule of EMERGENT_RULES) {
      const sHit = rule.solidInputs && Object.keys(rule.solidInputs).some((k) => curS.has(k))
      const fHit =
        (rule.liquidInputs && Object.keys(rule.liquidInputs).some((k) => curF.has(k))) ||
        (rule.gasInputs && Object.keys(rule.gasInputs).some((k) => curF.has(k)))
      if (sHit && fHit) {
        addRuleSubstances(rule)
        matchedAny = true
      }
    }
    curF.forEach(add)
    for (const it of tk.outputQueue || []) add(it.type)
    for (const it of tk.solids || []) add(it.type)
    if (!matchedAny && rec.length === 0) {
      add('water')
      add('steam')
    }
  }

  const hostC = b.type === 'chamber_ext' ? getChamberHost(game, x, y) : isChamber(b) ? { b } : null
  const hostT = b.type === 'tank_ext' ? getTankHost(game, x, y) : isTankBuilding(b) ? { b } : null

  if (hostC && hostC.b) {
    addChamberEquations(hostC.b)
  } else if (hostT && hostT.b) {
    addTankEquations(hostT.b)
  } else if (b.type === 'gas_sep') {
    for (const d of DIRECTIONS) {
      const res = resolveFluidSourceAcrossBridge(game, x, y, d)
      const nb = res
        ? res.b
        : inBounds(x + DX[d], y + DY[d])
          ? getBuildingAt(game, x + DX[d], y + DY[d])
          : null
      if (!nb) continue
      if (isContainer(nb)) {
        for (const [k, v] of Object.entries(nb.fluids || {})) if (v > 0.05) add(k)
      }
      if (isChamber(nb)) addChamberEquations(nb)
      else if (nb.type === 'chamber_ext') {
        const ch = getChamberHost(game, x + DX[d], y + DY[d])
        if (ch) addChamberEquations(ch.b)
      } else if (isTankBuilding(nb)) addTankEquations(nb)
      else if (nb.type === 'electrolyzer') {
        add('h2')
        add('o2')
      } else if (nb.type === 'intake') {
        add('o2')
      }
    }
    if (rec.length === 0) {
      for (const rule of EMERGENT_RULES) addRuleSubstances(rule)
    }
  } else if (b.type === 'storage') {
    for (const it of b.items || []) add(storageItemKey(it))
    for (const d of DIRECTIONS) {
      const nx = x + DX[d],
        ny = y + DY[d]
      if (!inBounds(nx, ny)) continue
      const nb = getBuildingAt(game, nx, ny)
      if (!nb) continue
      if (isChamber(nb)) addChamberEquations(nb)
      else if (nb.type === 'chamber_ext') {
        const ch = getChamberHost(game, nx, ny)
        if (ch) addChamberEquations(ch.b)
      } else if (nb.type === 'assembler') {
        const r = ASSEMBLER_RECIPES[nb.recipe]
        if (r) {
          Object.keys(r.inputs || {}).forEach(add)
          add(r.id)
        }
      }
    }
    if (rec.length === 0) {
      for (const rule of EMERGENT_RULES) addRuleSubstances(rule)
    }
  }
  return rec
}
