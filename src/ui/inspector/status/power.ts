import { streamText } from '../heat'
import { game } from '@/app/session'
import { formatPower } from '@/core/format'
import { AMBIENT_TEMP, CELL_MAX_KW, HYDRO_MAX_KW, REGULATOR_MAX_KW, TURBINE_MAX_KW } from '@/data/balance'
import { METRIC, TILE_M } from '@/data/scale'
import { RELAY_RANGE, SOLAR_OUTPUT, TERMINAL_SUPPLY_RADIUS, TERMINAL_LINK_RANGE } from '@/data/buildings'
import { ELECTROCHEM_SYSTEMS } from '@/data/reactions'
import { renderReactionBox } from '@/ui/dialogs/reactions'
import { element } from '@/ui/dom'

import type { Building } from '@/core/types/building'
import type { StatusView } from './view'

export function showPowerStatus(b: Building, { x, y, el, effEl, tagEl, rateEl }: StatusView) {
  const metric = game.world.space.scale === METRIC
  const range = (n: number) => (metric ? n * TILE_M + ' m' : n + ' 格')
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
  } else if (b.type === 'relay') {
    el.textContent = `联网半径 ${range(RELAY_RANGE)} · 连接 ${linkCount} 设施`
    const pct = net && net.demand > 0 ? Math.round(net.ratio * 100) : net && net.supply > 0 ? 100 : 0
    effEl.textContent = pct + '%'
    effEl.className = 'eff-pill ' + (pct >= 75 ? 'eff-high' : pct > 0 ? 'eff-mid' : 'eff-low')
    tagEl.textContent = '无线中继'
    rateEl.textContent = net ? `电网 ${formatPower(net.supply)}/${formatPower(net.demand)}` : '未联网'
  } else if (b.type === 'regulator') {
    const kw = Math.round(b.genKW || 0)
    el.textContent =
      (b.throttle ? '节流' : '做功膨胀') +
      ' · ' +
      (b.stream ? streamText(b.stream) : '后接高压管，前接低压管')
    effEl.textContent = Math.round((kw / REGULATOR_MAX_KW) * 100) + '%'
    effEl.className = 'eff-pill ' + (kw > 0 ? 'eff-high' : 'eff-low')
    tagEl.textContent = b.stateTag || '待机'
    rateEl.textContent = b.throttle
      ? '节流 · 不发电'
      : `+${formatPower(kw)} / 最高 ${formatPower(REGULATOR_MAX_KW)}`
    if (b.throttle) effEl.textContent = b.stream ? '通流' : '待流'
  } else if ((b.type === 'turbine' || b.type === 'hydro_turbine') && b.expander) {
    const rated = b.type === 'turbine' ? TURBINE_MAX_KW : HYDRO_MAX_KW
    el.textContent = b.stream ? '膨胀级 · ' + streamText(b.stream) : '膨胀级 · 后接高压管，前接低压设备'
    effEl.textContent = Math.round((b.genKW / rated) * 100) + '%'
    effEl.className = 'eff-pill ' + (b.genKW > 0 ? 'eff-high' : 'eff-low')
    tagEl.textContent = b.stateTag || '待机'
    rateEl.textContent = '+' + formatPower(b.genKW) + ' / 最高 ' + formatPower(rated)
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
    const kw = b.genKW || 0
    if (b.runner) {
      const h = b.runner
      const used = b.energy?.usedKW ?? 0
      const net = used - h.pumpKW
      el.textContent = h.rate
        ? `实流 ${h.rate.toFixed(1)} L/s · 轮前后压差 ${(h.inlet - h.outlet).toFixed(3)} bar · 发电 ${formatPower(kw)}`
        : h.reason
      effEl.textContent = h.rate ? '低水头' : kw ? '滑行' : '停流'
      effEl.className = 'eff-pill ' + (net > 0 ? 'eff-high' : 'eff-mid')
      tagEl.textContent = `带载 ${formatPower(used)} · 同管泵耗 ${formatPower(h.pumpKW)}`
      rateEl.textContent = `净功率 ${net < 0 ? '−' : ''}${formatPower(Math.abs(net))}`
      return
    }
    el.textContent =
      kw > 0
        ? `进液 ${(b.lastInPress || 0).toFixed(1)}bar · 压差发电 +${formatPower(kw)}`
        : '后接高位池液管 · 箭头朝下游管或水池'
    effEl.textContent = Math.round((kw / HYDRO_MAX_KW) * 100) + '%'
    effEl.className = 'eff-pill ' + (kw >= 25 ? 'eff-high' : kw > 0 ? 'eff-mid' : 'eff-low')
    tagEl.textContent = b.stateTag || '待机'
    rateEl.textContent = `+${formatPower(kw)} / 最高 ${formatPower(HYDRO_MAX_KW)}`
  } else if (b.type === 'cell') {
    const kw = Math.round(b.genKW || 0)
    const ch = Math.round(b.chargeKW || 0)
    const split = b.cellMode === 'electrolysis'
    const sys = b.activeSystemId ? ELECTROCHEM_SYSTEMS[b.activeSystemId] : null
    const socStr = b.storageActive ? ` · 电量 ${b.socPct || 0}%` : ''
    const pwrStr = b.testKW
      ? '测试耗散 ' + formatPower(b.testKW)
      : ch > 0
        ? (split ? '电解' : '充电') + ' -' + formatPower(ch)
        : '外供 +' + formatPower(kw)
    el.textContent = b.reactionLabel
      ? `${b.reactionLabel} (${b.voltageV.toFixed(2)}V)${socStr} · 槽温 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · ${pwrStr}`
      : split
        ? '接水、电网与集气管，调高外加电压'
        : `槽温 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 装入电极(铅/PbO₂/铁/铜/煤)+电解液(硫酸/水)或通入H₂/O₂`
    effEl.textContent = b.storageActive
      ? `${b.socPct || 0}%`
      : Math.round((kw / (sys?.maxKW ?? CELL_MAX_KW)) * 100) + '%'
    effEl.className =
      'eff-pill ' +
      (kw >= 80 || ch >= 40 || (b.socPct || 0) >= 60
        ? 'eff-high'
        : kw > 0 || ch > 0 || (b.socPct || 0) > 15
          ? 'eff-mid'
          : 'eff-low')
    tagEl.textContent = b.stateTag || '等待装填'
    rateEl.textContent =
      split || b.testKW
        ? pwrStr
        : ch > 0
          ? `充电 -${formatPower(ch)} / 120kW`
          : `+${formatPower(kw)} / 最高 ${formatPower(sys?.maxKW ?? CELL_MAX_KW)}`
    if (split) effEl.textContent = b.voltageV.toFixed(2) + ' V'
  } else if (b.type === 'terminal') {
    el.textContent = `供电半径 ${range(TERMINAL_SUPPLY_RADIUS)} · 连接 ${linkCount} 设施`
    const pct = net && net.demand > 0 ? Math.round(net.ratio * 100) : net && net.supply > 0 ? 100 : 0
    effEl.textContent = pct + '%'
    effEl.className = 'eff-pill ' + (pct >= 75 ? 'eff-high' : pct > 0 ? 'eff-mid' : 'eff-low')
    tagEl.textContent = metric ? '联网 ' + range(TERMINAL_LINK_RANGE) : '无线供电'
    rateEl.textContent = net ? `电网 ${formatPower(net.supply)}/${formatPower(net.demand)}` : '未联网'
  }
  const invBoxP = element('storageInvBox')
  if (invBoxP) invBoxP.classList.remove('show')
  renderReactionBox(b)
}
