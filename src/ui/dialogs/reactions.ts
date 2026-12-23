import { splitPathFor, splitPaths } from '@/data/electrochem'
import { FLUIDS } from '@/data/fluids'
import { liquidRules } from '@/data/phase'
import { getChamberStats } from '@/buildings/chambers'
import { activationTemperature, thermalStatus } from '@/simulation/thermal/process'
import { game } from '@/app/session'
import { ensureAudio } from '@/audio/effects'
import { isChamber, isTankBuilding } from '@/buildings/guards'
import { formatPower } from '@/core/format'
import type { Building } from '@/core/types/building'
import { AMBIENT_TEMP } from '@/data/balance'
import { CHEMICAL_REACTIONS, ELECTROCHEM_SYSTEMS, EMERGENT_RULES } from '@/data/reactions'
import { element } from '@/ui/dom'
import { ui } from '@/ui/state'
import { getBuildingAt } from '@/world/grid'

export function renderReactionBox(b: Building) {
  const box = element('reactionBox')
  if (!box) return
  const supportsChem =
    b &&
    (isChamber(b) ||
      isTankBuilding(b) ||
      b.type === 'coal_gen' ||
      b.type === 'electrolyzer' ||
      b.type === 'cell')
  if (!supportsChem) {
    box.classList.remove('show', 'clickable')
    ui.reactionBoxLastSig = ''
    return
  }
  const isSmelter = isChamber(b) || isTankBuilding(b)
  let rxn = null
  if (isSmelter && b.activeRuleId) {
    rxn = CHEMICAL_REACTIONS[b.activeRuleId]
  } else if (isChamber(b) && b.boilingLiquid && !b.lastRuleId) {
    const phase = liquidRules.get(b.boilingLiquid)
    if (phase)
      rxn = {
        id: phase.gas,
        name: phase.name + '汽化',
        isPhysical: true,
        equation: FLUIDS[phase.liquid].formula + ' → ' + FLUIDS[phase.gas].formula,
        condition: '加热至当前压力下的沸点',
      }
  } else if (isSmelter && b.lastRuleId) {
    rxn = CHEMICAL_REACTIONS[b.lastRuleId]
  } else if (b.type === 'coal_gen' && b.activeReactionId) {
    rxn = CHEMICAL_REACTIONS[b.activeReactionId]
  } else if (b.type === 'electrolyzer') {
    rxn = splitPathFor(b)?.reaction
  } else if (b.type === 'cell' && b.cellMode === 'electrolysis') {
    rxn = splitPaths.find((p) => p.reaction.id === b.activeSystemId)?.reaction
  } else if (b.type === 'cell' && b.activeSystemId) {
    const es = ELECTROCHEM_SYSTEMS[b.activeSystemId]
    if (!es && b.reactionLabel && b.reactionEquation)
      rxn = {
        id: b.activeSystemId,
        name: b.reactionLabel,
        equation: b.reactionEquation,
        condition: '按电极与介质配对',
        isPhysical: false,
      }
    if (es)
      rxn = {
        id: es.id,
        name: es.name,
        equation: es.equation,
        condition: `开路 ${es.voltageV}V · 额定 ${formatPower(es.maxKW)}`,
        isPhysical: false,
      }
  }
  const isActive = isSmelter
    ? !!b.activeRuleId || (isChamber(b) && (!!b.boilingNow || !!b.gasifyingNow))
    : b.type === 'electrolyzer'
      ? !!b.working
      : b.type === 'cell'
        ? (b.genKW || 0) > 0 || (b.chargeKW || 0) > 0 || !!b.testKW
        : !!b.burning
  const limit = isSmelter ? thermalStatus(b) : ''
  const sig = `${limit}:${b.type}:${rxn ? rxn.id : 'IDLE'}:${isActive ? 1 : 0}`
  if (sig === ui.reactionBoxLastSig && box.classList.contains('show')) return
  ui.reactionBoxLastSig = sig
  box.classList.add('show')
  box.classList.toggle('clickable', isSmelter)

  const rightHint = isSmelter
    ? `<span style="color:#38bdf8;font-weight:700;">自由涌现 · 查看规则库 ▾</span>`
    : `<span>反应方程式</span>`

  if (rxn) {
    box.classList.toggle('idle', !isActive)
    const kindTag = rxn.isPhysical ? '物理变化' : '化学反应'
    const statusTitle = limit
      ? `${limit} · ${rxn.name}`
      : isActive
        ? `${kindTag}：${rxn.name}`
        : `上次触发：${rxn.name}（待机）`
    box.innerHTML = `
            <div class="reaction-head">
              <span style="color:${isActive ? '#38bdf8' : '#cbd5e1'};font-weight:700;">${statusTitle}</span>
              ${rightHint}
            </div>
            <div class="reaction-eq">${rxn.equation}<span class="reaction-cond">${rxn.condition}</span></div>
          `
  } else {
    box.classList.add('idle')
    const hintEq =
      b.type === 'coal_gen'
        ? (CHEMICAL_REACTIONS.coal_combustion?.equation ?? '')
        : '按温压与容器内物质自动触发（点此查看全部物理/化学规则）'
    box.innerHTML = `
            <div class="reaction-head">
              <span>反应待机</span>
              ${rightHint}
            </div>
            <div class="reaction-eq" style="color:#93a4c3;font-size:11px;">${hintEq}</div>
          `
  }
}

const reactionModal = element('reactionModal')

const reactionSearch = element('reactionSearch', 'input')

function renderReactionPickerList() {
  const listEl = element('reactionPickerList')
  if (!listEl) return
  const b = ui.reactionPickerTarget
  const q = (reactionSearch.value || '').trim().toLowerCase()
  const curT = b ? ((isChamber(b) ? b.chamberTemp : b.temp) ?? AMBIENT_TEMP) : null
  const pressure = b ? (isChamber(b) ? b.chamberPress : b.pressure) : 0
  const pos = ui.selectedCell
  const reduction = pos && isChamber(b) ? getChamberStats(game, pos.x, pos.y).tempReduction : 0

  const items = []
  for (const r of EMERGENT_RULES) {
    const hay = `${r.name} ${r.equation} ${r.condition} ${r.summary || ''}`.toLowerCase()
    if (q && !hay.includes(q)) continue
    const isCur = b && b.activeRuleId === r.id
    const threshold = activationTemperature(r, pressure, reduction)
    const tempOk = curT !== null && curT + 0.5 >= threshold
    const badge = isCur
      ? '<span style="color:#34d399;font-weight:700;">● 正在触发</span>'
      : tempOk
        ? '<span style="color:#38bdf8;">温度已达标</span>'
        : `<span style="color:#94a3b8;">需 ≥${+threshold.toFixed(2)}°C</span>`
    items.push(`
            <div class="recipe-card ${isCur ? 'expanded' : ''}" style="cursor:default;">
              <div class="recipe-card-top">
                <div class="recipe-left">
                  <div class="recipe-meta-row">
                    <span class="machine-tag">${r.name}</span>
                    <span class="reaction-cond" style="margin-left:0;">${r.condition}</span>
                    ${badge}
                  </div>
                  <div class="recipe-formula" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;">${r.equation}</div>
                  <div style="font-size:11px;color:#93a4c3;margin-top:3px;">${r.summary || ''}</div>
                </div>
              </div>
            </div>
          `)
  }

  listEl.innerHTML = items.length
    ? items.join('')
    : `<div style="text-align:center;color:#93a4c3;font-size:12px;padding:16px 0;">未找到匹配的涌现规则</div>`
}
export function bindUiDialogsReactions() {
  element('reactionBox').addEventListener('click', () => {
    if (!ui.selectedCell) return
    const b = getBuildingAt(game, ui.selectedCell.x, ui.selectedCell.y)
    if (!b || !(isChamber(b) || isTankBuilding(b))) return
    ensureAudio()
    ui.reactionPickerTarget = b
    reactionSearch.value = ''
    renderReactionPickerList()
    reactionModal.classList.add('show')
  })

  element('closeReactionModal').addEventListener('click', () => reactionModal.classList.remove('show'))

  reactionModal.addEventListener('click', (e) => {
    if (e.target === reactionModal) reactionModal.classList.remove('show')
  })

  reactionSearch.addEventListener('input', () => renderReactionPickerList())
}
