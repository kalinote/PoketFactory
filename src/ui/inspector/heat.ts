import { isChamber, isConduit, isTankBuilding } from '@/buildings/guards'
import type { Building, ThermalReport } from '@/core/types/building'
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

export function updateHeatReport(b: Building) {
  const panel = element('heatReport')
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
