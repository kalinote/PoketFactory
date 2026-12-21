import { CHEMICAL_REACTIONS, EMERGENT_RULES } from '@/data/reactions'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { game } from '@/app/session'
import { isPortClosed } from '@/buildings/ports'
import { saveGame } from '@/persistence/local'
import { sfxRotate } from '@/audio/effects'
import { ui } from '@/ui/state'
import { updateInspector } from '@/ui/inspector/inspector'

export function getChamberFilterCandidates(host, portObj) {
  const solidSet = new Set()
  const gasSet = new Set()
  if (host) {
    const addRuleOutputs = (rule) => {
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
    const presentSolids = new Set((host.solids || []).map((s) => s.type))
    const presentGases = new Set()
    for (const [gk, amt] of Object.entries(host.gasesIn || {})) if (amt > 0.5) presentGases.add(gk)
    for (const [gk, amt] of Object.entries(host.gasOutBuf || {})) if (amt > 0.5) presentGases.add(gk)
    const hasWater = (host.waterInL || 0) > 0.005
    for (const rule of EMERGENT_RULES) {
      if (rule.liquidInputs && rule.liquidInputs.water) {
        if (hasWater) addRuleOutputs(rule)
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

function renderChamberPortFilters(controls, b, host) {
  const cands = getChamberFilterCandidates(host, b)
  ui.lastInspFilterSig = cands.solids.join(',') + '|' + cands.gases.join(',')
  if (b.solidOutDir >= 0 && !isPortClosed(b, b.solidOutDir)) {
    const solidOpts = [
      { id: 'auto', label: cands.solids.length > 0 ? '固出:自动' : '固出:自动(待反应)' },
      ...cands.solids.map((sk) => ({ id: sk, label: `仅${ITEMS[sk].name}` })),
    ]
    solidOpts.forEach((sf) => {
      const sBtn = document.createElement('button')
      sBtn.className = 'mini-btn' + ((b.solidFilter || 'auto') === sf.id ? ' selected' : '')
      sBtn.textContent = sf.label
      sBtn.title =
        sf.id === 'auto'
          ? '自动分配当前反应式产物（多固出口时自动分流不同固体）'
          : `仅从本端口输出 ${ITEMS[sf.id].name}`
      sBtn.addEventListener('click', () => {
        b.solidFilter = sf.id
        sfxRotate()
        saveGame(game)
        updateInspector()
      })
      controls.appendChild(sBtn)
    })
  }
  if (b.gasOutDir >= 0 && !isPortClosed(b, b.gasOutDir) && cands.gases.length > 0) {
    const gasOpts = [
      { id: 'auto', label: '流出:自动' },
      ...cands.gases.map((gk) => ({ id: gk, label: `仅${FLUIDS[gk].formula || FLUIDS[gk].name}` })),
    ]
    gasOpts.forEach((gf) => {
      const gBtn = document.createElement('button')
      gBtn.className = 'mini-btn' + ((b.gasFilter || 'auto') === gf.id ? ' selected' : '')
      gBtn.textContent = gf.label
      gBtn.title =
        gf.id === 'auto'
          ? '自动输出当前反应式气体（多气出口时自动分流不同气体）'
          : `仅从本端口输出 ${FLUIDS[gf.id].name}(${FLUIDS[gf.id].formula || gf.id})`
      gBtn.addEventListener('click', () => {
        b.gasFilter = gf.id
        sfxRotate()
        saveGame(game)
        updateInspector()
      })
      controls.appendChild(gBtn)
    })
  }
}
