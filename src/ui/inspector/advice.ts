import { getBuildingPowerDemand } from '@/buildings/kinds'
import type { Building } from '@/core/types/building'
import { ITEMS, type ItemId } from '@/data/items'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { element } from '@/ui/dom'
import { hasPortConfig } from './tabState'

function diagnose(b: Building) {
  const kw = getBuildingPowerDemand(b)
  if (kw && !b.powered) return ['未接电 · 让输电端覆盖这台设备', '放置输电端', 'terminal']
  if (kw && b.powerRatio < 1)
    return [`供电不足 · 需要 ${kw} kW，当前获得 ${Math.round(b.powerRatio * 100)}%`, '增加电源', 'solar']
  if (/堵塞|出口已满/.test(b.stateTag ?? '')) {
    if (hasPortConfig(b.type)) return ['出口堵塞 · 检查出口方向和下游容量', '检查接口', 'ports']
    if (b.type === 'pump' || b.type === 'cell' || (b.type === 'bottler' && b.mode === 'empty'))
      return ['出口堵塞 · 接入管道并检查下游容量', '铺管道', 'pipe']
    return ['出口堵塞 · 检查下游是否有空位', '铺传送带', 'belt']
  }
  if (b.type === 'assembler' && !b.crafting && !b.outputItem) {
    const recipe = ASSEMBLER_RECIPES[b.recipe]
    if (recipe) {
      const missing = Object.entries(recipe.inputs)
        .filter(([id, count]) => (b.buffer[id] ?? 0) < count)
        .map(([id]) => ITEMS[id as ItemId].name)
      if (missing.length) return ['缺少' + missing.join('、'), '选择配方', 'info']
    }
  }
  if (/待料|缺料|等料/.test(b.stateTag ?? ''))
    return ['等待原料 · 检查上游和入口方向', hasPortConfig(b.type) ? '检查接口' : '', 'ports']
  return []
}
export function updateAdvice(b: Building) {
  const [message = '', label = '', action = ''] = diagnose(b)
  const el = element('advice'),
    btn = element('fixIssue')
  if (el.textContent !== message) el.textContent = message
  if (btn.textContent !== label) btn.textContent = label
  btn.hidden = !label
  btn.dataset.action = action
}
