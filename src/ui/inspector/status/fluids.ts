import { mediumText } from '@/ui/inspector/environment'
import { thermalStatus } from '@/simulation/thermal/process'
import { game } from '@/app/session'
import { isPipe } from '@/buildings/guards'
import { formatMass } from '@/buildings/items'
import { getTankStats } from '@/buildings/tanks'
import type { Amounts } from '@/core/types/material'
import { AMBIENT_TEMP, INTAKE_BASE_RPM } from '@/data/balance'
import { FLUIDS, PHASE_PAIRS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import {
  getFluidCap,
  getFluidMapKind,
  getFluidPhasePoints,
  getFluidTotal,
  getGasTotal,
  getLiquidTotal,
  getMaxBarForType,
  getPressureTier,
  getPrimaryFluidKey,
  getTankVerticalLayers,
} from '@/simulation/fluid/properties'
import { renderReactionBox } from '@/ui/dialogs/reactions'
import { element } from '@/ui/dom'
import { getBuildingEfficiencyInfo } from '@/ui/inspector/efficiency'
import { renderPipePortBar } from '@/ui/ports/pipe'
import { renderTankPortBar } from '@/ui/ports/tank'
import { ui } from '@/ui/state'

import type { Building, Tank } from '@/core/types/building'
import type { StatusView } from './view'

function litres(n: number) {
  return n > 0 && n < 0.001 ? '<0.001' : String(+n.toFixed(n < 1 ? 3 : 1))
}

function formatFrozen(map: Amounts) {
  return Object.entries(map)
    .map(([key, volume]) => {
      const name = PHASE_PAIRS.find((pair) => pair.liquid === key)?.id
      return `${name === 'h2o' ? '冰' : '固态' + (FLUIDS[key]?.name ?? key).replace(/^液态/, '')} ${litres(volume)}L`
    })
    .join(' + ')
}

export function showTankStatus(b: Tank, { x, y, el, effEl, tagEl, rateEl }: StatusView) {
  const tSt = getTankStats(game, x, y)
  const capL = tSt.capL
  const solidCap = tSt.solidCap
  const maxBar = tSt.maxBar
  const fMap = b.fluids
  const liqL = getLiquidTotal(fMap)
  const gasSL = getGasTotal(fMap)
  const inSol = b.solids || []
  const outSol = b.outputQueue || []
  const allSol = [...inSol, ...outSol]
  const sCnt = allSol.length
  const parts = []
  if (b.frozen) parts.push(formatFrozen(b.frozen))
  if (liqL > 0) {
    const lNames = Object.entries(fMap)
      .filter(([k, v]) => v > 0 && FLUIDS[k]?.kind === 'liquid')
      .map(([k, v]) => `${FLUIDS[k]?.name ?? k} ${litres(v)}L`)
    parts.push(lNames.join('+'))
  }
  if (gasSL > 0.05) {
    const gNames = Object.entries(fMap)
      .filter(([k, v]) => v > 0.05 && FLUIDS[k]?.kind === 'gas')
      .sort((a, c) => c[1] - a[1])
      .map(([k, v]) => `${FLUIDS[k]?.formula ?? k} ${Math.round((v / gasSL) * 100)}%`)
    parts.push(`${gNames.join('+')} ${gasSL.toFixed(0)}SL`)
  }
  if (sCnt > 0) {
    const sMap: Amounts = {}
    for (const s of allSol) sMap[s.type] = (sMap[s.type] || 0) + 1
    const sNames = Object.entries(sMap).map(([k, c]) => `${ITEMS[k] ? (ITEMS[k]?.name ?? k) : k}×${c}`)
    parts.push(`固:${sNames.join(' ')}`)
  }
  const layers = getTankVerticalLayers(b)
  const layerStr = layers.length >= 2 ? ` · 分层(上→下): ${layers.map((l) => l.label).join('→')}` : ''
  el.textContent =
    parts.length > 0
      ? `${parts.join(' · ')} · ${(b.temp ?? AMBIENT_TEMP).toFixed(1)}°C${layerStr}`
      : `空置 · ${tSt.extCount + 1}格 · 容积 ${capL}L · 固${solidCap}格 · 耐压 ${maxBar}bar`
  const topP = (b.gasPress || 0).toFixed(1)
  const botP = (b.pressure || 0).toFixed(1)
  effEl.textContent = (b.liqHead || 0) > 0.05 ? `顶${topP}/底${botP}bar` : `${botP}/${maxBar}bar`
  effEl.className =
    'eff-pill ' +
    ((b.pressure || 0) >= maxBar * 0.7 ? 'eff-high' : (b.pressure || 0) > 0.5 ? 'eff-mid' : 'eff-low')
  tagEl.textContent =
    thermalStatus(b) ||
    b.lastPhaseEvent ||
    (b.ventingNow
      ? '开盖泄压中'
      : b.ventOpen
        ? '开盖常压(顶0bar)'
        : b.activeRuleId
          ? '罐内反应中'
          : b.boilingNow
            ? '沸腾产汽'
            : b.type === 'hp_tank'
              ? '高压密闭'
              : '低压密闭')
  rateEl.textContent = `液${litres(liqL)}/${capL}L · 气${gasSL.toFixed(0)}SL · 固${inSol.length}/${solidCap}${outSol.length ? '+' + outSol.length : ''}`
  const invBoxT = element('storageInvBox')
  if (invBoxT) invBoxT.classList.remove('show')
  if (ui.inspectorTab === 'ports') renderTankPortBar(x, y, b)
  renderReactionBox(b)
}

export function showFluidStatus(
  b: Building<'pipe' | 'insulated_pipe' | 'hp_pipe' | 'valve'>,
  { x, y, el, effEl, tagEl, rateEl }: StatusView,
) {
  const geoCap = getFluidCap(b.type)
  const maxBar = getMaxBarForType(b.type)
  const fMap = b.fluids
  const tot = getFluidTotal(fMap)
  const fluidKey = getPrimaryFluidKey(fMap)
  const kind = getFluidMapKind(fMap)
  const fDef = fluidKey ? FLUIDS[fluidKey] : null
  if (fluidKey && fDef && tot > 0) {
    const state = kind === 'gas' ? '气态' : '液态'
    if (kind === 'gas') {
      const parts = Object.entries(fMap)
        .filter(([, v]) => v > 0.05)
        .sort((a, c) => c[1] - a[1])
        .map(([k, v]) => `${FLUIDS[k]?.formula ?? k} ${Math.round((v / tot) * 100)}%`)
      const totalMassG = Object.entries(fMap).reduce(
        (sm, [k, v]) => sm + v * 1000 * (FLUIDS[k] ? FLUIDS[k].density : 0),
        0,
      )
      el.textContent = `${parts.join(' + ')} · ${state} ${b.temp.toFixed(1)}°C`
      effEl.textContent = `${b.pressure.toFixed(1)}/${maxBar}bar`
      effEl.className =
        'eff-pill ' + (b.pressure >= maxBar * 0.7 ? 'eff-high' : b.pressure > 0.5 ? 'eff-mid' : 'eff-low')
      tagEl.textContent =
        b.type === 'valve'
          ? b.open
            ? `开启 ${Math.round((b.flowRate ?? 1) * 100)}%`
            : '关闭'
          : getPressureTier(b.type) === 'high'
            ? '高压'
            : '低压'
      rateEl.textContent = `${tot.toFixed(1)}SL · ${formatMass(totalMassG)}`
    } else {
      const pts = getFluidPhasePoints(fluidKey, b.pressure)
      const pct = Math.round((tot / geoCap) * 100)
      el.textContent = b.solidifiedWarn
        ? `! ${fDef.name} 低温半凝固 (${b.temp.toFixed(1)}°C < 熔点 ${pts.meltC.toFixed(1)}°C，流速骤降，建议换隔热管或用换热器伴热)`
        : `${fDef.name}(${fDef.formula}) ${state} ${b.temp.toFixed(1)}°C · ${fDef.phaseLimit ?? `沸${pts.boilC.toFixed(1)}°C`}`
      effEl.textContent = `${b.pressure.toFixed(2)} bar`
      effEl.className =
        'eff-pill ' + (b.pressure >= 1.5 ? 'eff-high' : b.pressure > 0.2 ? 'eff-mid' : 'eff-low')
      tagEl.textContent =
        b.type === 'valve' ? (b.open ? `开启 ${Math.round((b.flowRate ?? 1) * 100)}%` : '关闭') : `${pct}%满`
      rateEl.textContent = `${tot.toFixed(1)}/${geoCap}L · ${formatMass(tot * 1000 * fDef.density)}`
    }
  } else {
    el.textContent = `空置 · 容积 ${geoCap}L · 耐压 ${maxBar}bar`
    effEl.textContent = '0.0 bar'
    effEl.className = 'eff-pill eff-low'
    tagEl.textContent =
      b.type === 'valve'
        ? b.open
          ? `开启 ${Math.round((b.flowRate ?? 1) * 100)}%`
          : '关闭'
        : getPressureTier(b.type) === 'high'
          ? '高压'
          : '低压'
    rateEl.textContent = `0/${geoCap}L`
  }
  if (b.lastPhaseEvent) tagEl.textContent = b.lastPhaseEvent
  if (b.frozen) {
    if (!tot) el.textContent = `管内凝固 · ${b.temp.toFixed(1)}°C`
    rateEl.textContent = formatFrozen(b.frozen) + ' · 加热可熔化'
  }
  if (b.held && getFluidTotal(b.held)) {
    const liquid = getLiquidTotal(b.held) > 0
    const stock = Object.entries(b.held)
      .map(([key, v]) => `${FLUIDS[key]?.name} ${litres(v)}${liquid ? 'L' : 'SL'}`)
      .join(' + ')
    rateEl.textContent = `滞留 ${stock} · ${liquid ? (b.type === 'hp_pipe' ? '排尽气体后取液' : '接疏水阀回收') : '接排气口或储罐'}`
  }
  const invBoxF = element('storageInvBox')
  if (invBoxF) invBoxF.classList.remove('show')
  if (ui.inspectorTab === 'ports' && isPipe(b)) renderPipePortBar(x, y, b)
  renderReactionBox(b)
}

export function showPumpStatus(
  b: Building<'pump' | 'intake'>,
  { x, y, el, effEl, tagEl, rateEl, pwrText }: StatusView,
) {
  const isIntake = b.type === 'intake'
  const tRpm = isIntake
    ? Math.round(typeof b.targetRpm === 'number' ? b.targetRpm : (b.speedMult || 1) * INTAKE_BASE_RPM)
    : 0
  const aRpm = isIntake ? Math.round(b.actualRpm || 0) : 0
  el.textContent = isIntake
    ? `${mediumText(x, y)} · ${b.blowingEnv ? '环境鼓风' : b.blowMode === 'mixed' ? '混合进气' : '管道供氧'} · ${aRpm}/${tRpm} RPM · ${pwrText}`
    : `${mediumText(x, y, true)} · ${pwrText}`
  if (isIntake) {
    const actRpmEl = document.getElementById('inspActualIntakeRpm')
    if (actRpmEl) actRpmEl.textContent = `实际 ${aRpm} RPM`
  }
  const eff = getBuildingEfficiencyInfo(b)
  effEl.textContent = eff.pct + '%'
  effEl.className = 'eff-pill ' + (eff.pct >= 75 ? 'eff-high' : eff.pct >= 30 ? 'eff-mid' : 'eff-low')
  tagEl.textContent = eff.stateTag
  rateEl.textContent = isIntake
    ? `${((b.lastFlowSLs || 0) * 60).toFixed(0)} SL/分`
    : `${((b.lastWaterLS ?? 0) * 60).toFixed(0)} L/分`
  const invBoxPu = element('storageInvBox')
  if (invBoxPu) invBoxPu.classList.remove('show')
  renderReactionBox(b)
}
