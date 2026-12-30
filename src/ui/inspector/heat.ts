import { logicSnapshot } from '@/simulation/fluid/logic'
import { game } from '@/app/session'
import { describeBlend } from '@/buildings/ports'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { HEAT_TO_KW } from '@/data/balance'
import { ITEMS } from '@/data/items'
import { isChamber, isConduit, isTankBuilding } from '@/buildings/guards'
import { formatLevel } from '@/data/structure'
import { controlPoint, measure } from '@/simulation/fluid/probes'
import { isActuator, signals } from '@/simulation/fluid/control'
import type { Building, StreamReading, ThermalReport } from '@/core/types/building'
import { FLUIDS } from '@/data/fluids'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { thermalStatus } from '@/simulation/thermal/process'
import { element } from '@/ui/dom'

const sides = ['北', '东', '南', '西']
const rate = (n: number) => Math.abs(n).toFixed(1)
function heatSources(r: ThermalReport, exchanger: boolean) {
  const parts: string[] = []
  if (Math.abs(r.phase) >= 0.05) parts.push((r.phase > 0 ? '相变放热 ' : '相变吸热 ') + rate(r.phase))
  if (Math.abs(r.reaction) >= 0.05) parts.push((r.reaction > 0 ? '放热 ' : '吸热 ') + rate(r.reaction))
  if (Math.abs(r.heating) >= 0.05)
    parts.push((exchanger ? '流体' : '控温') + (r.heating > 0 ? ' +' : ' −') + rate(r.heating))
  if (r.incoming >= 0.05) parts.push('传入 ' + rate(r.incoming) + ' · 主要来自' + sides[r.from] + '侧')
  if (r.outgoing >= 0.05) parts.push('传出 ' + rate(r.outgoing) + ' · 主要流向' + sides[r.to] + '侧')
  if (Math.abs(r.environment) >= 0.05)
    parts.push((r.environment > 0 ? '环境供热 ' : '环境散热 ') + rate(r.environment))
  return parts.join(' · ')
}

function processReadings(r: ThermalReport) {
  const parts: string[] = []
  if ((r.rejected ?? 0) > 0.05)
    parts.push('控温排热 ' + rate((r.rejected ?? 0) * r.capacity * HEAT_TO_KW) + ' kW')
  if (r.flue?.oxygenSLs !== undefined)
    parts.push(
      (r.flue.ducted ? '管道供风' : '自然通风') +
        ' · 耗氧 ' +
        rate(r.flue.oxygenSLs) +
        ' SL/s' +
        (r.flue.blocked ? ' · 烟气背压高' : (r.flue.supply ?? 1) < 0.99 ? ' · 供氧不足' : ''),
    )
  if (r.flue && Object.keys(r.flue.products).length)
    parts.push(
      '燃烧供热 ' +
        rate(r.heating * r.capacity * HEAT_TO_KW) +
        ' kW · ' +
        Object.entries(r.flue.products)
          .map(([k, n]) => (FLUIDS[k]?.formula ?? k) + ' ' + rate(n))
          .join(' + ') +
        ' SL/s ' +
        (r.flue.collected ? '进入气口' : '排入空气'),
    )
  const k = r.kinetics
  const separation = r.separation
  if (k?.shares) {
    const shares = Object.entries(k.shares)
      .filter(([, share]) => share >= 0.005)
      .map(([id, share]) => {
        const path = CHEMICAL_REACTIONS[id]?.surface?.label
        return (path ?? id) + ' ' + Math.round(share * 100) + '%'
      })
    parts.push('耗碳占比 ' + shares.join(' / '))
  }
  if (r.drive !== undefined)
    parts.push('反应驱动力 ' + (r.drive > 0 ? '+' : '') + (r.drive * 100).toFixed(0) + '%')
  if (k?.catalyzed) parts.push('催化生效')
  if (separation?.absorbedSL !== undefined)
    parts.push(
      (FLUIDS[separation.gas ?? '']?.formula ?? '') +
        ' ' +
        (separation.absorbedSL > 0 ? '吸收 ' : '析出 ') +
        rate(separation.absorbedSL) +
        ' SL/s',
    )
  if (separation?.vaporFractions)
    parts.push(
      '蒸气 ' +
        Object.entries(separation.vaporFractions)
          .map(([id, f]) => (FLUIDS[id]?.name ?? id) + ' ' + rate(100 * f) + '%')
          .join(' / '),
    )
  if (k && (k.shares || separation || k.catalyzed || Object.keys(k.partial).length > 1)) {
    const partial = Object.entries(k.partial)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
    if (partial.length)
      parts.push(
        '分压 ' +
          partial.map(([key, v]) => (FLUIDS[key]?.formula ?? key) + ' ' + v.toFixed(2)).join(' / ') +
          ' bar',
      )
    if (k.area > 1) parts.push('接触面积 ×' + rate(k.area))
    if (Number.isFinite(k.residence)) parts.push('预计停留 ' + rate(k.residence) + ' s')
  }
  return parts.join(' · ')
}

export function streamText(s: StreamReading) {
  return `${s.flow.toFixed(1)} ${s.kind === 'gas' ? 'SL' : 'L'}/s · ${s.inlet.toFixed(1)}→${s.outlet.toFixed(1)}°C`
}

export function updateHeatReport(b: Building) {
  if (b.type === 'cell' || b.type === 'electrolyzer') {
    const info = document.getElementById('electricReading')
    const e = b.energy?.electrical
    if (info) {
      const wear = e?.wearFraction
      info.textContent = e
        ? `${e.oxidation}氧化 · ${e.reduction}还原 · 电势差 ${e.openV.toFixed(2)} V · 端电压 ${e.terminalV.toFixed(2)} V · 电流 ${e.currentKA.toFixed(2)} kA` +
          (e.currentKA ? ` · 损耗 ${e.lossV.toFixed(2)} V` : '') +
          (wear ? ` · 负极已耗 ${(100 * wear).toFixed(1)}%` : '')
        : b.stateTag || '等待反应条件'
    }
  }
  const panel = element('heatReport')
  if (b.type === 'membrane') {
    panel.hidden = false
    const reading = (label: string, map: typeof b.residue) =>
      label + ' ' + rate(getFluidTotal(map)) + ' SL ' + describeBlend(map)
    element('heatTitle').textContent = reading('渗透', b.permeate)
    element('heatDetail').textContent = reading('滞留', b.residue)
    panel.dataset.trend = b.flux ? 'stable' : 'limited'
    return
  }
  if (isActuator(b) && b.control) {
    const c = b.control
    if (c.logic) {
      const d = logicSnapshot(game, game.world.space.nodes ?? [], 0).decide(c)
      panel.hidden = false
      element('heatTitle').textContent = d.reason
      element('heatDetail').textContent =
        '运行条件 ' + c.logic + (c.trip ? ' · 保护 ' + c.trip : '') + ' · 失联停机'
      panel.dataset.trend = d.failed || d.locked ? 'limited' : 'stable'
      return
    }
    const { name, unit } = signals[c.signal]
    panel.hidden = false
    const value = b.signalValue
    const origin = controlPoint(c, game.world.level)
    const reading =
      value === null
        ? (measure(game, origin, c.signal, c.component).reason ?? '信号丢失')
        : value === undefined
          ? '等待读数'
          : +value.toFixed(unit === 'bar' ? 4 : 2) + unit
    element('heatTitle').textContent =
      `${name} ${formatLevel(origin.z)} (${c.x + 1},${c.y + 1}) · ${reading} · ${c.manual ? '手动接管' : c.running ? '允许运行' : '自动停止'}`
    element('heatDetail').textContent = c.above
      ? `≥ ${c.high}${unit} 启动 · ≤ ${c.low}${unit} 停止`
      : `≤ ${c.low}${unit} 启动 · ≥ ${c.high}${unit} 停止`
    if (b.energy?.workKW) {
      const e = b.energy
      element('heatDetail').textContent +=
        ' · 做功 ' +
        rate(e.workKW) +
        ' kW · ' +
        (e.drawKW ? '耗电 ' + rate(e.drawKW) : '发电 ' + rate(e.generationKW)) +
        ' kW · 余热 ' +
        rate(e.heatKW) +
        ' kW'
    }
    panel.dataset.trend = value === null ? 'limited' : 'stable'
    return
  }
  if (
    b.energy?.electrical ||
    b.energy?.generationKW ||
    b.energy?.drawKW ||
    b.energy?.heatKW ||
    b.type === 'cell'
  ) {
    const e = b.energy
    const notes: string[] = []
    const power: string[] = []
    if (e) {
      if (e.drawKW) power.push('耗电 ' + rate(e.drawKW) + ' kW')
      if (e.workKW)
        power.push(
          (b.type === 'electrolyzer' || (b.type === 'cell' && b.cellMode === 'electrolysis')
            ? '电解 '
            : '做功 ') +
            rate(e.workKW) +
            ' kW',
        )
      if (e.generationKW) power.push('发电 ' + rate(e.generationKW) + ' kW')
      if (e.curtailedKW && e.curtailedKW > 0.05)
        power.push('用电 ' + rate(e.usedKW ?? 0) + ' · 弃电 ' + rate(e.curtailedKW) + ' kW')
      if (e.fluidHeatKW) power.push('入液热 ' + rate(e.fluidHeatKW) + ' kW')
      if (e.heatKW) power.push((b.type === 'pump' ? '散热 ' : '余热 ') + rate(e.heatKW) + ' kW')
      for (const [k, v] of Object.entries(e.products)) {
        const fluid = FLUIDS[k]
        notes.push(
          (fluid?.formula ?? k) + ' ' + Number(v.toFixed(3)) + (fluid?.kind === 'gas' ? ' SL/s' : ' L/s'),
        )
      }
    }
    if (b.type === 'cell') {
      const r = b.thermal
      if (r && r.outgoing > 0.001)
        notes.push('向' + sides[r.to] + '导热 ' + rate(r.outgoing * r.capacity * HEAT_TO_KW) + ' kW')
      else if (e?.heatKW) notes.push('可接导热管')
      const label = (items: typeof b.anode) =>
        items[0]
          ? ITEMS[items[0].type].name + '×' + items.filter((s) => s.type === items[0]?.type).length
          : '空'
      if (b.cellMode === 'electrolysis') {
        notes.unshift(
          '介质 ' +
            describeBlend(b.electrolyte) +
            ' · 正面暂存 ' +
            rate(getFluidTotal(b.gasOutBuf)) +
            ' SL' +
            (b.divided !== false ? ' · 右侧 ' + rate(getFluidTotal(b.splitGas ?? {})) + ' SL' : ''),
        )
      } else notes.unshift('负极 ' + label(b.anode) + ' / 正极 ' + label(b.cathode))
    }
    panel.hidden = false
    element('heatTitle').textContent = power.join(' · ') || '待机 · 暂无能量转换'
    element('heatDetail').textContent = notes.join(' · ') || b.stateTag
    panel.dataset.trend = e?.heatKW ? 'hot' : 'stable'
    return
  }
  if (b.type === 'heat_exchanger' && b.isolated) {
    panel.hidden = false
    const channel = (i: number) => {
      const s = b.channels?.[i]
      return s
        ? `${sides[(s.dir + 2) % 4]}→${sides[s.dir]}  ${streamText(s)}`
        : (i === 0 ? '南北' : '东西') + '路 · 待流'
    }
    element('heatTitle').textContent = channel(0)
    element('heatDetail').textContent = channel(1)
    panel.dataset.trend = 'stable'
    return
  }
  const reactor = isChamber(b) || isTankBuilding(b)
  const r = reactor || isConduit(b) ? b.thermal : null
  panel.hidden = !r
  if (!r) return
  const net = r.heating + r.phase + r.reaction + r.environment + r.incoming - r.outgoing
  const continuous = isChamber(b) && (b.boilingNow || b.gasifyingNow || b.combustingNow)
  const id = reactor ? (b.activeRuleId ?? r.candidate ?? (continuous ? b.lastRuleId : null)) : null
  const rule = id ? CHEMICAL_REACTIONS[id] : null
  const title =
    rule && reactor
      ? rule.name + (b.activeRuleId ? ' ' + Math.floor(b.progress * 100) + '%' : '')
      : (isTankBuilding(b) && b.lastPhaseEvent) ||
        (isChamber(b) && b.boilingLiquid && (FLUIDS[b.boilingLiquid]?.name ?? '液体') + '汽化') ||
        '热流'
  const status = reactor ? thermalStatus(b) : ''
  const value = Math.abs(net) < 0.05 ? '热平衡' : (net > 0 ? '净升温 ' : '净降温 ') + rate(net) + '°C/s'
  const source = heatSources(r, b.type === 'heat_exchanger')
  const head = element('heatTitle')
  const detail = element('heatDetail')
  const label = [title, status, value].filter(Boolean).join(' · ')
  if (head.textContent !== label) head.textContent = label
  const note = [processReadings(r), source ? '°C/s  ' + source : '暂无明显热交换'].filter(Boolean).join(' · ')
  if (detail.textContent !== note) detail.textContent = note
  panel.dataset.trend = r.limit ? 'limited' : net >= 0.05 ? 'hot' : net <= -0.05 ? 'cold' : 'stable'
}
