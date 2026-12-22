import { isChamber, isConduit, isTankBuilding } from '@/buildings/guards'
import { isActuator, signals } from '@/simulation/fluid/control'
import type { Building, StreamReading, ThermalReport } from '@/core/types/building'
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

export function streamText(s: StreamReading) {
  return `${s.flow.toFixed(1)} ${s.kind === 'gas' ? 'SL' : 'L'}/s · ${s.inlet.toFixed(1)}→${s.outlet.toFixed(1)}°C`
}

export function updateHeatReport(b: Building) {
  const panel = element('heatReport')
  if (isActuator(b) && b.control) {
    const c = b.control
    const { name, unit } = signals[c.signal]
    panel.hidden = false
    const value = b.signalValue
    const reading = value === null ? '信号丢失' : value === undefined ? '等待读数' : +value.toFixed(1) + unit
    element('heatTitle').textContent =
      `${name} (${c.x + 1},${c.y + 1}) · ${reading} · ${c.running ? '允许运行' : '自动停止'}`
    element('heatDetail').textContent = c.above
      ? `≥ ${c.high}${unit} 启动 · ≤ ${c.low}${unit} 停止`
      : `≤ ${c.low}${unit} 启动 · ≥ ${c.high}${unit} 停止`
    panel.dataset.trend = value === null ? 'limited' : 'stable'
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
      : (isTankBuilding(b) && b.lastPhaseEvent) || '热流'
  const status = reactor ? thermalStatus(b) : ''
  const value = Math.abs(net) < 0.05 ? '热平衡' : (net > 0 ? '净升温 ' : '净降温 ') + rate(net) + '°C/s'
  const source = heatSources(r, b.type === 'heat_exchanger')
  const head = element('heatTitle')
  const detail = element('heatDetail')
  const label = [title, status, value].filter(Boolean).join(' · ')
  if (head.textContent !== label) head.textContent = label
  const note = source ? '°C/s  ' + source : '暂无明显热交换'
  if (detail.textContent !== note) detail.textContent = note
  panel.dataset.trend = r.limit ? 'limited' : net >= 0.05 ? 'hot' : net <= -0.05 ? 'cold' : 'stable'
}
