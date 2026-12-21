import {
  AMBIENT_TEMP,
  CAST_MOLDS,
  CELL_MAX_KW,
  CHAMBER_MOD_ROLES,
  HYDRO_MAX_KW,
  INTAKE_BASE_RPM,
  PACKER_DEFAULT_COUNT,
  PACKER_DEFAULT_INTERVAL,
  PACKER_MAX_ITEMS,
  PUMP_RATE_LS,
  REGULATOR_MAX_KW,
  STORAGE_CAP,
  TANK_MOD_ROLES,
  TURBINE_MAX_KW,
} from '@/data/balance'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import {
  COAL_GEN_OUTPUT,
  MERGER_MODES,
  RELAY_RANGE,
  SOLAR_OUTPUT,
  TERMINAL_SUPPLY_RADIUS,
} from '@/data/buildings'
import { ELECTROCHEM_SYSTEMS } from '@/data/reactions'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import {
  ensureFluidsMap,
  getFluidCap,
  getFluidMapKind,
  getFluidMatterState,
  getFluidPhasePoints,
  getFluidTotal,
  getGasTotal,
  getLiquidTotal,
  getMaxBarForType,
  getPressureTier,
  getTankVerticalLayers,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { formatMass, formatVolume, getItemVolumeCm3, itemLabel, storageItemKey } from '@/buildings/items'
import { formatPower } from '@/core/format'
import { game } from '@/app/session'
import { getBridgeAxisInfo } from '@/buildings/connections'
import { getBuildingEfficiencyInfo } from '@/ui/inspector/efficiency'
import {
  getBuildingPowerDemand,
  isBeltType,
  isFluidContainer,
  isPipeType,
  isPowerFacility,
  isThermalChamber,
} from '@/buildings/kinds'
import { getChamberFilterCandidates } from '@/ui/inspector/chamberFilters'
import { getChamberHost, getChamberStats } from '@/buildings/chambers'
import { getEnvWindSpeed } from '@/simulation/environment/temperature'
import { getGasSepOutMask, getPortFilterList } from '@/buildings/ports'
import { isPortClosed } from '@/buildings/masks'
import { getOre } from '@/world/grid'
import { getTankHost, getTankStats, isTank } from '@/buildings/tanks'
import { hasPortConfig } from '@/ui/inspector/tabState'
import { renderBeltItemBox } from '@/ui/inspector/belt'
import { renderPipePortBar } from '@/ui/ports/pipe'
import { renderPortsTabView } from '@/ui/ports/diagram'
import { renderReactionBox } from '@/ui/dialogs/reactions'
import { renderStorageInventoryBox } from '@/ui/inspector/storage'
import { renderTankPortBar } from '@/ui/ports/tank'
import { ui } from '@/ui/state'
import { updateInspector } from '@/ui/inspector/inspector'

export function updateInspectorStatusOnly() {
  if (!ui.selectedCell) return
  const { x, y } = ui.selectedCell
  const b = game.world.grid[y][x]
  if (!b) return
  const el = document.getElementById('inspStatus')
  const effEl = document.getElementById('inspEff')
  const tagEl = document.getElementById('inspStateTag')
  const rateEl = document.getElementById('inspRate')
  const mLbl = document.getElementById('inspMetricLabel')
  if (mLbl) mLbl.textContent = isFluidContainer(b.type) ? '压力' : '效率'

  if (isPowerFacility(b.type)) {
    const net = b.netId >= 0 ? game.world.powerState.networks[b.netId] : null
    const linkCount = game.world.powerState.links.filter(
      (l) => (l.x1 === x && l.y1 === y) || (l.x2 === x && l.y2 === y),
    ).length
    if (b.type === 'solar') {
      el.textContent = `持续发电 +${formatPower(SOLAR_OUTPUT)}`
      effEl.textContent = '100%'
      effEl.className = 'eff-pill eff-high'
      tagEl.textContent = `已连接 ${linkCount} 设施`
      rateEl.textContent = net
        ? `电网 ${formatPower(net.supply)}/${formatPower(net.demand)}`
        : `+${formatPower(SOLAR_OUTPUT)}`
    } else if (b.type === 'coal_gen') {
      el.textContent = b.burning
        ? `燃烧发电中 (煤 ${b.fuelQueue.length}/3)`
        : `等待煤炭 (${b.fuelQueue.length}/3)`
      effEl.textContent = b.burning ? '100%' : '0%'
      effEl.className = 'eff-pill ' + (b.burning ? 'eff-high' : 'eff-low')
      tagEl.textContent = `已连接 ${linkCount} 设施`
      rateEl.textContent = b.burning ? `+${formatPower(COAL_GEN_OUTPUT)}` : '0kW'
    } else if (b.type === 'relay') {
      el.textContent = `链接半径 ${RELAY_RANGE} 格 · 连接 ${linkCount} 设施`
      const pct = net && net.demand > 0 ? Math.round(net.ratio * 100) : net && net.supply > 0 ? 100 : 0
      effEl.textContent = pct + '%'
      effEl.className = 'eff-pill ' + (pct >= 75 ? 'eff-high' : pct > 0 ? 'eff-mid' : 'eff-low')
      tagEl.textContent = '无线中继'
      rateEl.textContent = net ? `电网 ${formatPower(net.supply)}/${formatPower(net.demand)}` : '未联网'
    } else if (b.type === 'regulator') {
      const kw = Math.round(b.genKW || 0)
      el.textContent = kw > 0 ? `高压→低压膨胀发电 +${formatPower(kw)}` : '后接高压管 · 前接低压管'
      effEl.textContent = Math.round((kw / REGULATOR_MAX_KW) * 100) + '%'
      effEl.className = 'eff-pill ' + (kw > 0 ? 'eff-high' : 'eff-low')
      tagEl.textContent = b.stateTag || '待机'
      rateEl.textContent = `+${formatPower(kw)} / 最高 ${formatPower(REGULATOR_MAX_KW)}`
    } else if (b.type === 'turbine') {
      const kw = Math.round(b.genKW || 0)
      el.textContent =
        kw > 0
          ? `进气 ${Math.round(b.lastInTemp || AMBIENT_TEMP)}°C · 气压/热能发电 +${formatPower(kw)}`
          : '后接高压/高温气管 · 前接低压管或排气口'
      effEl.textContent = Math.round((kw / TURBINE_MAX_KW) * 100) + '%'
      effEl.className = 'eff-pill ' + (kw >= 40 ? 'eff-high' : kw > 0 ? 'eff-mid' : 'eff-low')
      tagEl.textContent = b.stateTag || '待机'
      rateEl.textContent = `+${formatPower(kw)} / 最高 ${formatPower(TURBINE_MAX_KW)}`
    } else if (b.type === 'hydro_turbine') {
      const kw = Math.round(b.genKW || 0)
      el.textContent =
        kw > 0
          ? `进水 ${(b.lastInPress || 0).toFixed(1)}bar · 水压动能发电 +${formatPower(kw)}`
          : '后接高压水管 · 前接低压水管或水域排水'
      effEl.textContent = Math.round((kw / HYDRO_MAX_KW) * 100) + '%'
      effEl.className = 'eff-pill ' + (kw >= 25 ? 'eff-high' : kw > 0 ? 'eff-mid' : 'eff-low')
      tagEl.textContent = b.stateTag || '待机'
      rateEl.textContent = `+${formatPower(kw)} / 最高 ${formatPower(HYDRO_MAX_KW)}`
    } else if (b.type === 'cell') {
      const kw = Math.round(b.genKW || 0)
      const ch = Math.round(b.chargeKW || 0)
      const sys = b.activeSystemId ? ELECTROCHEM_SYSTEMS[b.activeSystemId] : null
      const socStr = sys && sys.id === 'lead_acid_battery' ? ` · 电量 ${b.socPct || 0}%` : ''
      const pwrStr = ch > 0 ? `充电 -${formatPower(ch)}` : `发电 +${formatPower(kw)}`
      el.textContent = sys
        ? `${sys.name} (${sys.voltageV}V)${socStr} · 槽温 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · ${pwrStr}`
        : `槽温 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 装入电极(铅/PbO₂/铁/铜/煤)+电解液(硫酸/水)或通入H₂/O₂`
      effEl.textContent =
        sys && sys.id === 'lead_acid_battery'
          ? `${b.socPct || 0}%`
          : Math.round((kw / CELL_MAX_KW) * 100) + '%'
      effEl.className =
        'eff-pill ' +
        (kw >= 80 || ch >= 40 || (b.socPct || 0) >= 60
          ? 'eff-high'
          : kw > 0 || ch > 0 || (b.socPct || 0) > 15
            ? 'eff-mid'
            : 'eff-low')
      tagEl.textContent = b.stateTag || '等待装填'
      rateEl.textContent =
        ch > 0 ? `充电 -${formatPower(ch)} / 120kW` : `+${formatPower(kw)} / 最高 ${formatPower(CELL_MAX_KW)}`
    } else if (b.type === 'terminal') {
      el.textContent = `供电半径 ${TERMINAL_SUPPLY_RADIUS} 格 · 连接 ${linkCount} 设施`
      const pct = net && net.demand > 0 ? Math.round(net.ratio * 100) : net && net.supply > 0 ? 100 : 0
      effEl.textContent = pct + '%'
      effEl.className = 'eff-pill ' + (pct >= 75 ? 'eff-high' : pct > 0 ? 'eff-mid' : 'eff-low')
      tagEl.textContent = '无线供电'
      rateEl.textContent = net ? `电网 ${formatPower(net.supply)}/${formatPower(net.demand)}` : '未联网'
    }
    const invBoxP = document.getElementById('storageInvBox')
    if (invBoxP) invBoxP.classList.remove('show')
    renderReactionBox(b)
    return
  }

  const demand = getBuildingPowerDemand(b)
  const pwrText =
    demand > 0
      ? !b.powered
        ? '⚡未接电'
        : b.powerRatio < 1
          ? `⚡缺电${Math.round(b.powerRatio * 100)}%`
          : `⚡${formatPower(demand)}`
      : ''

  if (isTank(b.type)) {
    const tSt = getTankStats(game, x, y)
    const capL = tSt.capL
    const solidCap = tSt.solidCap
    const maxBar = tSt.maxBar
    const fMap = ensureFluidsMap(b)
    syncLegacyFluidFields(b)
    const liqL = getLiquidTotal(fMap)
    const gasSL = getGasTotal(fMap)
    const inSol = b.solids || []
    const outSol = b.outputQueue || []
    const allSol = [...inSol, ...outSol]
    const sCnt = allSol.length
    const parts = []
    if (liqL > 0.01) {
      const lNames = Object.entries(fMap)
        .filter(([k, v]) => v > 0.01 && FLUIDS[k] && FLUIDS[k].kind === 'liquid')
        .map(([k, v]) => `${FLUIDS[k].name} ${v.toFixed(1)}L`)
      parts.push(lNames.join('+'))
    }
    if (gasSL > 0.05) {
      const gNames = Object.entries(fMap)
        .filter(([k, v]) => v > 0.05 && FLUIDS[k] && FLUIDS[k].kind === 'gas')
        .sort((a, c) => c[1] - a[1])
        .map(([k, v]) => `${FLUIDS[k].formula} ${Math.round((v / gasSL) * 100)}%`)
      parts.push(`${gNames.join('+')} ${gasSL.toFixed(0)}SL`)
    }
    if (sCnt > 0) {
      const sMap = {}
      for (const s of allSol) sMap[s.type] = (sMap[s.type] || 0) + 1
      const sNames = Object.entries(sMap).map(([k, c]) => `${ITEMS[k] ? ITEMS[k].name : k}×${c}`)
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
    tagEl.textContent = b.ventingNow
      ? '开盖泄压中'
      : b.ventOpen
        ? '开盖常压(顶0bar)'
        : b.activeRuleId
          ? '罐内反应中'
          : b.boilingNow
            ? '沸腾产汽'
            : b.type === 'hp_tank'
              ? '高压密闭'
              : '低压密闭'
    rateEl.textContent = `液${liqL.toFixed(0)}/${capL}L · 气${gasSL.toFixed(0)}SL · 固${inSol.length}/${solidCap}${outSol.length ? '+' + outSol.length : ''}`
    const invBoxT = document.getElementById('storageInvBox')
    if (invBoxT) invBoxT.classList.remove('show')
    if (ui.tankInspTab === 'ports') renderTankPortBar(x, y, b)
    renderReactionBox(b)
    return
  }
  if (isFluidContainer(b.type)) {
    const geoCap = getFluidCap(b.type)
    const maxBar = getMaxBarForType(b.type)
    const fMap = ensureFluidsMap(b)
    const tot = syncLegacyFluidFields(b)
    const kind = getFluidMapKind(fMap)
    const fDef = b.fluidType ? FLUIDS[b.fluidType] : null
    if (fDef && tot > 0.01) {
      const st = getFluidMatterState(b.fluidType, b.temp, b.pressure)
      if (kind === 'gas') {
        const parts = Object.entries(fMap)
          .filter(([, v]) => v > 0.05)
          .sort((a, c) => c[1] - a[1])
          .map(([k, v]) => `${FLUIDS[k].formula} ${Math.round((v / tot) * 100)}%`)
        const totalMassG = Object.entries(fMap).reduce(
          (sm, [k, v]) => sm + v * 1000 * (FLUIDS[k] ? FLUIDS[k].density : 0),
          0,
        )
        el.textContent = `${parts.join(' + ')} · ${st.name} ${b.temp.toFixed(1)}°C`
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
        const pts = getFluidPhasePoints(b.fluidType, b.pressure)
        const pct = Math.round((tot / geoCap) * 100)
        el.textContent = b.solidifiedWarn
          ? `⚠️ ${fDef.name} 低温半凝固 (${b.temp.toFixed(1)}°C < 熔点 ${pts.meltC.toFixed(1)}°C，流速骤降，建议换隔热管或用换热器伴热)`
          : `${fDef.name}(${fDef.formula}) ${st.name} ${b.temp.toFixed(1)}°C · 沸${pts.boilC.toFixed(1)}°C`
        effEl.textContent = `${b.pressure.toFixed(2)} bar`
        effEl.className =
          'eff-pill ' + (b.pressure >= 1.5 ? 'eff-high' : b.pressure > 0.2 ? 'eff-mid' : 'eff-low')
        tagEl.textContent =
          b.type === 'valve'
            ? b.open
              ? `开启 ${Math.round((b.flowRate ?? 1) * 100)}%`
              : '关闭'
            : `${pct}%满`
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
    const invBoxF = document.getElementById('storageInvBox')
    if (invBoxF) invBoxF.classList.remove('show')
    if (ui.tankInspTab === 'ports' && isPipeType(b.type)) renderPipePortBar(x, y, b)
    renderReactionBox(b)
    return
  }
  if (b.type === 'pump' || b.type === 'intake') {
    const isIntake = b.type === 'intake'
    const tRpm = isIntake
      ? Math.round(typeof b.targetRpm === 'number' ? b.targetRpm : (b.speedMult || 1) * INTAKE_BASE_RPM)
      : 0
    const aRpm = isIntake ? Math.round(b.actualRpm || 0) : 0
    el.textContent = isIntake
      ? `转速 ${aRpm}/${tRpm} RPM · 进风 ${(b.lastFlowSLs || 0).toFixed(0)} SL/s · ${b.blowingEnv ? '环境强风扩散' : '管道供氧'} · ${pwrText}`
      : `抽水 H₂O · ${pwrText}`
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
      : `${(PUMP_RATE_LS * 60 * game.runtime.speedMult * (eff.pct / 100)).toFixed(0)} L/分`
    const invBoxPu = document.getElementById('storageInvBox')
    if (invBoxPu) invBoxPu.classList.remove('show')
    renderReactionBox(b)
    return
  }

  if (b.type === 'miner') {
    const ore = getOre(game, x, y)
    el.textContent = (ore ? `开采 ${itemLabel(ore)}` : '未在矿脉上') + (pwrText ? ` · ${pwrText}` : '')
  } else if (isThermalChamber(b.type)) {
    const cSt = getChamberStats(game, x, y)
    const tNow = Math.round(b.chamberTemp ?? AMBIENT_TEMP)
    const pNow = (b.chamberPress || 0).toFixed(1)
    const tSet = typeof b.targetTempC === 'number' ? b.targetTempC : 750
    const gIn = b.gasesIn || {}
    const gOut = b.gasOutBuf || {}
    const gTot = (k) => (gIn[k] || 0) + (gOut[k] || 0)
    const parts = []
    if ((b.solids || []).length > 0) parts.push(`固:${b.solids.length}/${cSt.solidCap}`)
    if (gTot('o2') >= 1) parts.push(`O₂:${gTot('o2').toFixed(0)}`)
    if (gTot('co') >= 1) parts.push(`CO:${gTot('co').toFixed(0)}`)
    if (gTot('co2') >= 1) parts.push(`CO₂:${gTot('co2').toFixed(0)}`)
    if (gTot('steam') >= 1) parts.push(`汽:${gTot('steam').toFixed(0)}`)
    if (gTot('h2') >= 1) parts.push(`H₂:${gTot('h2').toFixed(0)}`)
    if (gTot('so2') >= 1) parts.push(`SO₂:${gTot('so2').toFixed(0)}`)
    if ((b.waterInL || 0) >= 0.01) parts.push(`水:${b.waterInL.toFixed(2)}L`)
    if ((b.ch3ohInL || 0) >= 0.01) parts.push(`甲醇:${b.ch3ohInL.toFixed(2)}L`)
    for (const [lk, lv] of Object.entries(b.liqOutBuf || {})) {
      if (lv >= 0.01) parts.push(`${FLUIDS[lk]?.name || lk}:${lv.toFixed(1)}L`)
    }
    const matStr = parts.length ? parts.join(' ') : '空腔'
    const extTag = cSt.extCount > 0 ? ` · ${cSt.extCount + 1}格` : ''
    const heatLbl =
      b.type === 'furnace'
        ? (b.burnTimer || 0) > 0
          ? `燃煤中 ${b.burnTimer.toFixed(1)}s`
          : b.burnEnabled === false
            ? '点火关'
            : '无电燃煤'
        : `设${tSet > 0 ? tSet + '°C' : '关'}`
    el.textContent = b.portWarn ? `⚠️ ${b.portWarn}` : `${tNow}°C/${pNow}bar(${heatLbl})${extTag} · ${matStr}`
    if (b.type === 'smelter') {
      const actTEl = document.getElementById('inspActualTargetTemp')
      if (actTEl) {
        const effTShow = typeof b.effectiveTargetTempC === 'number' ? b.effectiveTargetTempC : tSet
        actTEl.textContent = tSet <= 0 ? '加热关闭' : `实际控温 ${effTShow}°C`
      }
    }
    const actBpEl = document.getElementById('inspActualBackPress')
    if (actBpEl) {
      const setBp = b.backPressBar || 0
      const effBp = typeof b.effectiveBackPressBar === 'number' ? b.effectiveBackPressBar : setBp
      actBpEl.textContent = setBp <= 0 ? '直排 (0 bar)' : `实际背压 ${effBp.toFixed(1)} bar`
    }
    if (!ui.inUpdateInspector) {
      const candsNow = getChamberFilterCandidates(b, b)
      const sigNow = candsNow.solids.join(',') + '|' + candsNow.gases.join(',')
      if (sigNow !== ui.lastInspFilterSig) {
        ui.lastInspFilterSig = sigNow
        updateInspector()
        return
      }
    }
  } else if (b.type === 'tank_ext') {
    const host = getTankHost(game, x, y)
    const rObj = TANK_MOD_ROLES.find((m) => m.id === (b.modRole || 'cap')) || TANK_MOD_ROLES[0]
    const tStE = host ? getTankStats(game, host.x, host.y) : null
    el.textContent = host
      ? `${rObj.name} · 共享${host.b.type === 'hp_tank' ? '高压罐' : '储罐'} ${tStE.capL}L / ${(host.b.temp ?? AMBIENT_TEMP).toFixed(0)}°C / ${(host.b.pressure || 0).toFixed(1)}bar`
      : `${rObj.name} · 未连接主储罐`
    effEl.textContent = host ? `${(host.b.pressure || 0).toFixed(1)}/${tStE.maxBar}bar` : '未连通'
    effEl.className = 'eff-pill ' + (host ? 'eff-mid' : 'eff-low')
    tagEl.textContent = host ? `${tStE.extCount + 1}格储罐` : '独立'
    rateEl.textContent = host ? `容积 ${tStE.capL}L · 固${tStE.solidCap}格` : '请紧贴储罐'
    const invBoxTE = document.getElementById('storageInvBox')
    if (invBoxTE) invBoxTE.classList.remove('show')
    if (ui.tankInspTab === 'ports') renderTankPortBar(x, y, b)
    renderReactionBox(host ? host.b : b)
    return
  } else if (b.type === 'chamber_ext') {
    const host = getChamberHost(game, x, y)
    const rObj = CHAMBER_MOD_ROLES.find((m) => m.id === (b.modRole || 'port')) || CHAMBER_MOD_ROLES[0]
    el.textContent = host
      ? `${rObj.name} · 共享主腔 ${Math.round(host.b.chamberTemp ?? AMBIENT_TEMP)}°C / ${(host.b.chamberPress || 0).toFixed(1)}bar`
      : `${rObj.name} · 未连接主电热反应腔`
    if (!ui.inUpdateInspector) {
      const candsNow = getChamberFilterCandidates(host ? host.b : null, b)
      const sigNow = candsNow.solids.join(',') + '|' + candsNow.gases.join(',')
      if (sigNow !== ui.lastInspFilterSig) {
        ui.lastInspFilterSig = sigNow
        updateInspector()
        return
      }
    }
  } else if (b.type === 'compressor') {
    el.textContent = `低压→高压增压 · ${pwrText}`
  } else if (b.type === 'gas_sep') {
    const gsOm = getGasSepOutMask(b)
    const fltSet = []
    for (let d = 0; d < 4; d++) {
      if (isPortClosed(b, d) || (gsOm & (1 << d)) === 0) continue
      for (const gk of getPortFilterList(b, d)) {
        if (FLUIDS[gk]?.kind === 'gas' && !fltSet.includes(gk)) fltSet.push(gk)
      }
    }
    const fltTxt =
      fltSet.length > 0 ? fltSet.map((k) => FLUIDS[k].formula).join(', ') : '未设过滤(按端口分流)'
    el.textContent = `气体过滤: ${fltTxt} · 仅气体出入 · ${pwrText}`
  } else if (b.type === 'electrolyzer') {
    el.textContent = `存水 ${((b.waterInL || 0) * 1000).toFixed(0)}mL · 2H₂O → 2H₂ + O₂ · ${pwrText}`
  } else if (b.type === 'vent') {
    el.textContent = b.venting
      ? `正在排空管网气体 (${(b.ventRate || 0).toFixed(1)}SL/s)`
      : '接在管道/反应腔气口自动排气'
  } else if (b.type === 'heat_pipe') {
    el.textContent = `管体温度 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 导热 ${Math.round(b.lastTransferKW || 0)}kW · 仅导热不传料（随距离有热损）`
  } else if (b.type === 'heat_exchanger') {
    const hxVol = getFluidTotal(b.fluids || {})
    const hxKind = getFluidMapKind(b.fluids || {})
    const hxFluidTxt =
      hxVol > 0.01
        ? hxKind === 'gas'
          ? ` · 通气 ${FLUIDS[b.fluidType]?.name || ''} ${Math.round(hxVol)}SL`
          : ` · 通液 ${FLUIDS[b.fluidType]?.name || ''} ${hxVol.toFixed(1)}L`
        : ''
    const wbNow = getEnvWindSpeed(game, x, y)
    const windTxt = wbNow > 0.1 ? ` · 风速 ${wbNow.toFixed(1)}×` : ''
    el.textContent = `核心 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 换热 ${Math.round(b.lastTransferKW || 0)}kW${hxFluidTxt}${windTxt}`
  } else if (b.type === 'steam_trap') {
    el.textContent = b.draining
      ? `正在排出冷凝水 (${(b.lastDrainLS || 0).toFixed(1)}L/s)`
      : '自动排出相邻管道冷凝液态水，防蒸汽管液封'
  } else if (b.type === 'caster') {
    const mold = CAST_MOLDS.find((m) => m.id === (b.mold || 'gear')) || CAST_MOLDS[0]
    const fMap = b.inFluids || {}
    const tot = getFluidTotal(fMap)
    const bodyT = Math.round(typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP)
    const compStr = Object.entries(fMap)
      .filter(([, v]) => v > 0.02)
      .map(([k, v]) => `${FLUIDS[k]?.name || k} ${v.toFixed(1)}L`)
      .join(' + ')
    const castStr = b.crafting
      ? `${b.activeMat ? b.activeMat.fullName : mold.name} 模腔${Math.round(b.castTemp ?? bodyT)}°C(需≤${b.activeMat ? b.activeMat.meltC : 0}°C)`
      : compStr
        ? `坩埚: ${compStr} (${tot.toFixed(1)}/${mold.needL}L)`
        : `通入液体 (${tot.toFixed(1)}/${mold.needL}L)`
    el.textContent = `机体${bodyT}°C · ${castStr} · ${pwrText}`
  } else if (b.type === 'assembler') {
    const rec = ASSEMBLER_RECIPES[b.recipe] || ASSEMBLER_RECIPES.circuit
    const parts = Object.entries(rec.inputs).map(([k, v]) => `${ITEMS[k].name} ${b.buffer[k] || 0}/${v}`)
    el.textContent = (b.crafting ? `制造 ${rec.name}中` : parts.join(' · ')) + ` · ${pwrText}`
  } else if (b.type === 'bridge') {
    const ns = getBridgeAxisInfo(game, x, y, 0)
    const ew = getBridgeAxisInfo(game, x, y, 1)
    el.textContent = `南北(↕): ${ns.label} · 东西(↔): ${ew.label}`
  } else if (b.type === 'splitter') {
    el.textContent = '自动均衡分流'
  } else if (b.type === 'merger') {
    const mObj = MERGER_MODES.find((m) => m.id === b.mode) || MERGER_MODES[0]
    const held = ['L', 'C', 'R'].filter((sd) => b.inSlots[sd] !== null).length
    el.textContent = `${mObj.name} · 缓存 ${held}/3`
  } else if (b.type === 'storage') {
    const totalMassG = b.items.reduce((sum, it) => {
      const k = storageItemKey(it)
      return sum + ((ITEMS[k] && ITEMS[k].massG) || 0)
    }, 0)
    const totalVol = b.items.reduce((sum, it) => sum + getItemVolumeCm3(storageItemKey(it)), 0)
    el.textContent =
      `库存 ${b.items.length}/${STORAGE_CAP} · ${formatMass(totalMassG)} · ${formatVolume(totalVol)}` +
      (b.outPaused ? ' · 暂停' : '')
  } else {
    el.textContent = b.item ? `运送 ${itemLabel(b.item.type)}` : '空载'
  }

  const eff = getBuildingEfficiencyInfo(b)
  effEl.textContent = eff.pct + '%'
  effEl.className = 'eff-pill ' + (eff.pct >= 75 ? 'eff-high' : eff.pct >= 30 ? 'eff-mid' : 'eff-low')
  tagEl.textContent = eff.stateTag
  rateEl.textContent = eff.massRateStr
    ? `${eff.actual} ${eff.unit} (${eff.massRateStr})`
    : `${eff.actual} ${eff.unit}`

  const invBox = document.getElementById('storageInvBox')
  if (invBox) {
    if (b.type === 'storage') {
      invBox.classList.add('show')
      renderStorageInventoryBox(b)
    } else if (isBeltType(b.type)) {
      invBox.classList.add('show')
      ui.storageCustomItemKey = null
      renderBeltItemBox(b)
    } else {
      invBox.classList.remove('show')
      ui.storageCustomItemKey = null
    }
  }
  if (ui.tankInspTab === 'ports' && hasPortConfig(b.type)) {
    renderPortsTabView(x, y, b)
  }
  if (b.type === 'packer') {
    const actTEl = document.getElementById('inspActualPackerTimer')
    if (actTEl) {
      const iv = Number(b.packIntervalSec) || PACKER_DEFAULT_INTERVAL
      const n = (b.buf || []).length
      const rem = n > 0 ? ` · 剩 ${Math.max(0, iv - (b.packTimer || 0)).toFixed(1)}s` : ''
      actTEl.textContent = `已装 ${n}/${PACKER_MAX_ITEMS} · 周期 ${iv}s${rem}`
    }
    const actCEl = document.getElementById('inspActualPackerCount')
    if (actCEl) {
      const tc = Math.max(
        1,
        Math.min(PACKER_MAX_ITEMS, Math.round(b.packTargetCount || PACKER_DEFAULT_COUNT)),
      )
      actCEl.textContent = `已装 ${(b.buf || []).length}/${tc} 个`
    }
  }
  renderReactionBox(b)
}
