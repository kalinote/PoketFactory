import { traceLine } from '../trace'
import { wallReading } from '@/simulation/thermal/immersion'
import { formatLevel } from '@/data/structure'
import { FACES, cellId, heightOf } from '@/world/space/geometry'
import { joint, lineFamily } from '@/world/space/lines'
import { pumpHead } from '@/simulation/fluid/head'
import { gasInventory, liquidInventory } from '@/simulation/chemistry/inventory'
import { mediumText } from '@/ui/inspector/environment'
import { streamText, updateHeatReport } from './heat'
import { updateAdvice } from './advice'
import { game } from '@/app/session'
import { getChamberHost, getChamberStats } from '@/buildings/chambers'
import { getBridgeAxisInfo } from '@/buildings/connections'
import { isBelt, isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { formatMass, formatVolume, getItemVolumeCm3, itemLabel, storageItemKey } from '@/buildings/items'
import { getBuildingPowerDemand, isPowerFacility, isStopped } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import { describeBlend, getGasSepOutMask, getPortFilterList } from '@/buildings/ports'
import { getTankHost, getTankStats } from '@/buildings/tanks'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import { formatPower } from '@/core/format'
import {
  AMBIENT_TEMP,
  DX,
  DY,
  CAST_MOLDS,
  CHAMBER_MOD_ROLES,
  PACKER_DEFAULT_COUNT,
  PACKER_DEFAULT_INTERVAL,
  PACKER_MAX_ITEMS,
  STORAGE_CAP,
  TANK_MOD_ROLES,
} from '@/data/balance'
import { MERGER_MODES } from '@/data/buildings'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { getEnvWindSpeed } from '@/simulation/environment/temperature'
import { getFluidMapKind, getFluidTotal } from '@/simulation/fluid/properties'
import { renderReactionBox } from '@/ui/dialogs/reactions'
import { element } from '@/ui/dom'
import { renderBeltItemBox } from '@/ui/inspector/belt'
import { getChamberFilterCandidates } from '@/ui/inspector/chamberFilters'
import { getBuildingEfficiencyInfo } from '@/ui/inspector/efficiency'
import { renderStorageInventoryBox } from '@/ui/inspector/storage'
import { hasPortConfig } from '@/ui/inspector/tabState'
import { renderPortsTabView } from '@/ui/ports/diagram'
import { renderTankPortBar } from '@/ui/ports/tank'
import { ui } from '@/ui/state'
import { canDrainToSurface } from '@/simulation/environment/media'
import { getBuildingAt, getOre } from '@/world/grid'
import { showFluidStatus, showPumpStatus, showTankStatus } from './status/fluids'
import { showPowerStatus } from './status/power'

export function updateInspectorStatusOnly() {
  if (!ui.selectedCell) return
  const { x, y } = ui.selectedCell
  const b = getBuildingAt(game, x, y)
  if (!b) return
  const host =
    b.type === 'chamber_ext'
      ? getChamberHost(game, x, y)
      : b.type === 'tank_ext'
        ? getTankHost(game, x, y)
        : null
  updateHeatReport(host?.b ?? b)
  updateAdvice(b)
  const wall = element('wallReading')
  const z = game.world.level
  const line = lineFamily(b.type)
  const trace = element('lineTrace', 'button')
  trace.hidden = true
  if (isContainer(b) && b.head) {
    const h = b.head
    const id = h.limit ?? h.highest
    trace.hidden = false
    trace.textContent =
      (h.filled ? '已充液' : '未充满') +
      ' · ' +
      (h.limit !== undefined ? '定位受限段 ' : '最高点 ') +
      formatLevel(heightOf(id)) +
      '　›'
    trace.onclick = () =>
      traceLine(b, { x, y, z }, () => {
        element('inspectorBar').classList.add('show')
        updateInspectorStatusOnly()
      })
  }
  wall.hidden = !line && b.type !== 'pump'
  if (!wall.hidden) {
    const id = cellId(x, y, z)
    const info = [formatLevel(z)]
    for (const d of FACES) {
      const to = joint(game.world.space, id, d)
      if (to !== undefined) info.push('北东南西顶底'[d] + '接 ' + formatLevel(heightOf(to)))
    }
    if (b.type === 'pump') {
      const rate = b.lastWaterLS ?? 0
      info.push(
        b.energy && rate > 0
          ? '折算压升 ' + ((10 * b.energy.workKW) / rate).toFixed(3) + ' bar'
          : '最大压升 ' + pumpHead(b.powered && !isStopped(b) ? b.powerRatio : 0).toFixed(2) + ' bar',
      )
      info.push(rate.toFixed(1) + ' L/s')
    } else if (line !== 'belt' && b.type !== 'vent' && b.type !== 'steam_trap') {
      const { wet, media, buried } = wallReading(game.world, id)
      const fluids = media.map((key) => FLUIDS[key]?.name ?? key)
      info.push(
        wet
          ? fluids.join(' / ') + ' · 浸没 ' + Math.round(wet * 100) + '%'
          : buried
            ? '接触沉积物'
            : '空气中',
      )
      const kw = b.wallKW ?? 0
      info.push((kw > 0 ? '吸热 ' : kw < 0 ? '散热 ' : '净热流 ') + Math.abs(kw).toFixed(1) + ' kW')
    }
    if (isContainer(b) && b.head) {
      // The action row already names the flow mode or fault. Show local
      // conditions here even if the restriction is on another floor.
      if (!b.head.filled) info.push('本段未充满')
      else if (!b.head.flowLS) info.push('本段已充液')
      if (b.head.lossBar !== undefined) info.push('管损 ' + b.head.lossBar.toFixed(4) + ' bar')
    }
    wall.textContent = info.join(' · ')
  }
  const el = element('inspStatus')
  const effEl = element('inspEff')
  const tagEl = element('inspStateTag')
  const rateEl = element('inspRate')
  const mLbl = element('inspMetricLabel')
  if (mLbl) mLbl.textContent = isContainer(b) ? '压力' : '效率'

  if (b.type === 'placeholder') {
    el.textContent = '旧档占位 · 可拆除'
    effEl.textContent = '—'
    effEl.className = 'eff-pill'
    tagEl.textContent = '已停用'
    rateEl.textContent = '无产出'
    return
  }
  const demand = getBuildingPowerDemand(b)
  const pwrText =
    demand > 0
      ? !b.powered
        ? '未接电'
        : b.powerRatio < 1
          ? `缺电${Math.round(b.powerRatio * 100)}%`
          : `${formatPower(demand)}`
      : ''

  const view = { x, y, el, effEl, tagEl, rateEl, pwrText }
  if (isPowerFacility(b.type, b.legacy) || b.type === 'regulator') return showPowerStatus(b, view)
  if (isTankBuilding(b)) return showTankStatus(b, view)
  if (isContainer(b)) return showFluidStatus(b, view)
  if (b.type === 'pump' || b.type === 'intake') return showPumpStatus(b, view)

  if (b.type === 'miner') {
    const ore = getOre(game, x, y)
    el.textContent = (ore ? `开采 ${itemLabel(ore)}` : '未在矿脉上') + (pwrText ? ` · ${pwrText}` : '')
  } else if (isChamber(b)) {
    const cSt = getChamberStats(game, x, y)
    const tNow = Math.round(b.chamberTemp ?? AMBIENT_TEMP)
    const pNow = (b.chamberPress || 0).toFixed(1)
    const tSet = typeof b.targetTempC === 'number' ? b.targetTempC : 750
    const gas = gasInventory(b)
    const total = getFluidTotal(gas)
    const parts = []
    if (b.solids.length > 0) parts.push(`固 ${b.solids.length}/${cSt.solidCap}`)
    if (total >= 1) parts.push(`${total.toFixed(0)} SL · ${describeBlend(gas)}`)
    for (const [k, n] of Object.entries(liquidInventory(b)))
      if (n >= 0.01) parts.push(`${FLUIDS[k]?.name ?? k} ${n.toFixed(2)}L`)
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
    el.textContent = b.portWarn ? `! ${b.portWarn}` : `${tNow}°C/${pNow}bar(${heatLbl})${extTag} · ${matStr}`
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
    if (ui.inspectorTab === 'ports') {
      const candsNow = getChamberFilterCandidates(b, b)
      const sigNow = candsNow.solids.join(',') + '|' + candsNow.gases.join(',')
      if (sigNow !== ui.chamberFilterSignature) {
        ui.chamberFilterSignature = sigNow
        ui.portSignature = ''
      }
    }
  } else if (b.type === 'tank_ext') {
    const host = getTankHost(game, x, y)
    const rObj = TANK_MOD_ROLES.find((m) => m.id === (b.modRole || 'cap')) || requiredAt(TANK_MOD_ROLES, 0)
    const tStE = host && getTankStats(game, host.x, host.y)
    el.textContent =
      tStE && host
        ? `${rObj.name} · 共享${host.b.type === 'hp_tank' ? '高压罐' : '储罐'} ${tStE.capL}L / ${(host.b.temp ?? AMBIENT_TEMP).toFixed(0)}°C / ${(host.b.pressure || 0).toFixed(1)}bar`
        : `${rObj.name} · 未连接主储罐`
    effEl.textContent = tStE && host ? `${(host.b.pressure || 0).toFixed(1)}/${tStE.maxBar}bar` : '未连通'
    effEl.className = 'eff-pill ' + (tStE && host ? 'eff-mid' : 'eff-low')
    tagEl.textContent = tStE && host ? `${tStE.extCount + 1}格储罐` : '独立'
    rateEl.textContent = tStE && host ? `容积 ${tStE.capL}L · 固${tStE.solidCap}格` : '请紧贴储罐'
    const invBoxTE = element('storageInvBox')
    if (invBoxTE) invBoxTE.classList.remove('show')
    if (ui.inspectorTab === 'ports') renderTankPortBar(x, y, b)
    renderReactionBox(tStE && host ? host.b : b)
    return
  } else if (b.type === 'chamber_ext') {
    const host = getChamberHost(game, x, y)
    const rObj =
      CHAMBER_MOD_ROLES.find((m) => m.id === (b.modRole || 'port')) || requiredAt(CHAMBER_MOD_ROLES, 0)
    el.textContent = host
      ? `${rObj.name} · 共享主腔 ${Math.round(host.b.chamberTemp ?? AMBIENT_TEMP)}°C / ${(host.b.chamberPress || 0).toFixed(1)}bar`
      : `${rObj.name} · 未连接主电热反应腔`
    if (ui.inspectorTab === 'ports') {
      const candsNow = getChamberFilterCandidates(host ? host.b : null, b)
      const sigNow = candsNow.solids.join(',') + '|' + candsNow.gases.join(',')
      if (sigNow !== ui.chamberFilterSignature) {
        ui.chamberFilterSignature = sigNow
        ui.portSignature = ''
      }
    }
  } else if (b.type === 'compressor') {
    el.textContent = b.stream ? streamText(b.stream) : `低压→高压 · ${pwrText || '自动停机'}`
  } else if (b.type === 'membrane') {
    el.textContent =
      '渗透流量 ' + (b.flux ?? 0).toFixed(1) + ' SL/s · 背压 ' + (b.backBar ?? 0).toFixed(2) + ' bar'
  } else if (b.type === 'gas_sep') {
    const gsOm = getGasSepOutMask(b)
    const fltSet: string[] = []
    for (const d of DIRECTIONS) {
      if (isPortClosed(b, d) || (gsOm & (1 << d)) === 0) continue
      for (const gk of getPortFilterList(b, d)) {
        if (FLUIDS[gk]?.kind === 'gas' && !fltSet.includes(gk)) fltSet.push(gk)
      }
    }
    const fltTxt =
      fltSet.length > 0 ? fltSet.map((k) => FLUIDS[k]?.formula ?? k).join(', ') : '未设过滤(按端口分流)'
    el.textContent = `气体过滤: ${fltTxt} · 仅气体出入 · ${pwrText}`
  } else if (b.type === 'electrolyzer') {
    const feed = FLUIDS[b.feedId ?? 'water']
    el.textContent = `${feed?.name ?? '原液'} ${((b.waterInL || 0) * 1000).toFixed(0)}mL · ${b.energy?.electrical?.terminalV.toFixed(1) ?? '—'} V · ${pwrText}`
  } else if (b.type === 'vent') {
    el.textContent = b.venting
      ? `正在排空管网气体 (${(b.ventRate || 0).toFixed(1)}SL/s)`
      : '接在管道/反应腔气口自动排气'
    el.textContent += ' · ' + mediumText(x, y)
  } else if (b.type === 'heat_pipe') {
    el.textContent = `管体温度 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 导热 ${Math.round(b.lastTransferKW || 0)}kW · 仅导热不传料（随距离有热损）`
  } else if (b.type === 'heat_exchanger') {
    const hxVol = getFluidTotal(b.fluids || {})
    const hxKind = getFluidMapKind(b.fluids || {})
    const hxFluidTxt =
      hxVol > 0.01
        ? hxKind === 'gas'
          ? ` · 通气 ${FLUIDS[b.fluidType ?? '']?.name || ''} ${Math.round(hxVol)}SL`
          : ` · 通液 ${FLUIDS[b.fluidType ?? '']?.name || ''} ${hxVol.toFixed(1)}L`
        : ''
    const wbNow = getEnvWindSpeed(game, x, y)
    const windTxt = wbNow > 0.1 ? ` · 风速 ${wbNow.toFixed(1)}×` : ''
    el.textContent = b.isolated
      ? `双流路 · 隔壁换热 ${b.lastTransferKW.toFixed(1)} kW`
      : `核心 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 换热 ${Math.round(b.lastTransferKW || 0)}kW${hxFluidTxt}${windTxt}`
  } else if (b.type === 'steam_trap') {
    el.textContent = b.draining
      ? `正在排液 (${(b.lastDrainLS || 0).toFixed(1)}L/s)`
      : '接低压管或普通储罐，只排液体'
    const nx = x + DX[b.dir],
      ny = y + DY[b.dir]
    if (canDrainToSurface(game, nx, ny)) el.textContent += ' · 排向前方水域或坑内'
  } else if (b.type === 'caster') {
    const mold = CAST_MOLDS.find((m) => m.id === (b.mold || 'gear')) || requiredAt(CAST_MOLDS, 0)
    const fMap = b.inFluids || {}
    const tot = getFluidTotal(fMap)
    const bodyT = Math.round(typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP)
    const compStr = Object.entries(fMap)
      .filter(([, v]) => v > 0.02)
      .map(([k, v]) => `${FLUIDS[k]?.name || k} ${v.toFixed(1)}L`)
      .join(' + ')
    const castStr = b.crafting
      ? `${b.activeMat ? b.activeMat.fullName : mold.name} 模腔${Math.round(b.castTemp ?? bodyT)}°C(需≤${b.activeMat ? b.activeMat.meltC : 0}°C) · 凝固 ${Math.floor(100 * (b.solidFraction ?? 0))}%`
      : compStr
        ? `坩埚: ${compStr} (${tot.toFixed(1)}/${mold.needL}L)`
        : `通入液体 (${tot.toFixed(1)}/${mold.needL}L)`
    el.textContent = `机体${bodyT}°C · ${castStr} · ${pwrText}`
  } else if (b.type === 'assembler') {
    const rec = ASSEMBLER_RECIPES[b.recipe] || ASSEMBLER_RECIPES.circuit
    const parts = Object.entries(rec.inputs).map(
      ([k, v]) => `${ITEMS[k]?.name ?? k} ${b.buffer[k] || 0}/${v}`,
    )
    el.textContent = (b.crafting ? `制造 ${rec.name}中` : parts.join(' · ')) + ` · ${pwrText}`
  } else if (b.type === 'bridge') {
    const ns = getBridgeAxisInfo(game, x, y, 0)
    const ew = getBridgeAxisInfo(game, x, y, 1)
    el.textContent = `南北(↕): ${ns.label} · 东西(↔): ${ew.label}`
  } else if (b.type === 'splitter') {
    el.textContent = '自动均衡分流'
  } else if (b.type === 'merger') {
    const mObj = MERGER_MODES.find((m) => m.id === b.mode) || requiredAt(MERGER_MODES, 0)
    const held = ['L', 'C', 'R'].filter((sd) => b.inSlots[sd] !== null).length
    el.textContent = `${mObj.name} · 缓存 ${held}/3`
  } else if (b.type === 'storage') {
    const totalMassG = b.items.reduce((sum, it) => {
      const k = storageItemKey(it)
      return sum + (ITEMS[k]?.massG || 0)
    }, 0)
    const totalVol = b.items.reduce((sum, it) => sum + getItemVolumeCm3(storageItemKey(it)), 0)
    el.textContent =
      `库存 ${b.items.length}/${STORAGE_CAP} · ${formatMass(totalMassG)} · ${formatVolume(totalVol)}` +
      (b.outPaused ? ' · 暂停' : '')
  } else {
    el.textContent = 'item' in b && b.item ? `运送 ${itemLabel(b.item.type)}` : '空载'
  }

  const eff = getBuildingEfficiencyInfo(b)
  effEl.textContent = eff.pct + '%'
  effEl.className = 'eff-pill ' + (eff.pct >= 75 ? 'eff-high' : eff.pct >= 30 ? 'eff-mid' : 'eff-low')
  tagEl.textContent = eff.stateTag
  rateEl.textContent = eff.massRateStr
    ? `${eff.actual} ${eff.unit} (${eff.massRateStr})`
    : `${eff.actual} ${eff.unit}`

  if (b.type === 'heat_exchanger' && b.isolated) rateEl.textContent = b.lastTransferKW.toFixed(1) + ' kW'
  if (b.type === 'compressor') rateEl.textContent = pwrText
  if (b.type === 'membrane') {
    rateEl.textContent = (b.flux ?? 0).toFixed(1) + ' SL/s'
    tagEl.textContent = b.flux ? '分离中' : b.stateTag
  }
  const invBox = element('storageInvBox')
  if (invBox) {
    if (b.type === 'storage') {
      invBox.classList.add('show')
      renderStorageInventoryBox(b, updateInspectorStatusOnly)
    } else if (isBelt(b)) {
      invBox.classList.add('show')
      ui.storageCustomItemKey = null
      renderBeltItemBox(b, updateInspectorStatusOnly)
    } else {
      invBox.classList.remove('show')
      ui.storageCustomItemKey = null
    }
  }
  if (ui.inspectorTab === 'ports' && hasPortConfig(b.type)) {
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
