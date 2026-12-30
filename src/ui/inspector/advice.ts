import { logicSnapshot } from '@/simulation/fluid/logic'
import { faceNames, formatLevel } from '@/data/structure'
import { rotate } from '@/core/directions'
import { game } from '@/app/session'
import { ui } from '@/ui/state'
import { intakeWarning } from './environment'
import { isContainer, isChamber, isTankBuilding } from '@/buildings/guards'
import { getBuildingPowerDemand, isStopped } from '@/buildings/kinds'
import type { Building } from '@/core/types/building'
import { ITEMS, type ItemId } from '@/data/items'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { element } from '@/ui/dom'
import { hasPortConfig } from './tabState'

function diagnose(b: Building) {
  if ('control' in b && b.control?.logic) {
    const d = logicSnapshot(game, game.world.space.nodes ?? [], 0).decide(b.control)
    if (!d.running) return [d.reason, '追踪条件', 'logic']
  }
  if (b.type === 'cell' && b.cellMode === 'electrolysis') {
    if (/出口|积压/.test(b.stateTag)) {
      const dir = /右侧/.test(b.stateTag) ? rotate(b.dir) : b.dir
      return [
        formatLevel(game.world.level) + ' · ' + faceNames[dir] + '侧' + b.stateTag,
        '定位出口',
        'outlet',
      ]
    }
    if (b.divided === false) return ['共室混合产气 · 两种气体从正面排出', '设备参数', 'info']
  }
  if (b.type === 'placeholder') return ['原内容已移除。拆除方块后可重新建造。']
  if (b.missing?.length) return ['缺失物质已由占位方块标记，其他库存保留。']
  if ('control' in b && b.control && !b.control.manual && b.signalValue === null)
    return ['测点无读数，已停止 · 请检查介质或重选测点', '设备参数', 'info']
  if (isStopped(b) && (!('control' in b) || !b.control || b.control.manual))
    return ['手动停机 · 可在设备参数中重新启动', '设备参数', 'info']
  if (b.type === 'belt' && b.stateTag === '轨面浸液')
    return ['退水后自动恢复，也可换用隧道带', '隧道带', 'insulated_belt']
  if (isContainer(b) && b.head) {
    const h = b.head
    if (h.reason) return [h.reason, h.limit !== undefined ? '定位受限段' : '查看管线', 'trace']
    if (h.flowLS > 0)
      return [
        (h.pumped ? '泵送' : '自流') + ' · ' + Number(h.flowLS.toFixed(2)) + ' L/s',
        '查看最高点',
        'trace',
      ]
  }
  if (b.flowWarning) return [b.flowWarning, hasPortConfig(b.type) ? '检查接口' : '', 'ports']
  if (b.type === 'membrane' && !b.flux) return [b.stateTag + '。背面接有压气管，正面和右侧分别接管']
  if (b.type === 'cell' && b.cellMode === 'electrolysis' && /出口|积压/.test(b.stateTag))
    return [b.stateTag, '铺管道', 'pipe']
  if (b.type === 'caster' && b.crafting && b.progress >= 1 && (b.solidFraction ?? 0) < 1 && b.powered)
    return ['模内尚有液体，给机体接通冷端导热管', '铺导热管', 'heat_pipe']
  if ((b.type === 'regulator' || b.type === 'turbine') && (b.warmSeconds ?? 0) >= 2)
    return ['出口偏热 · 若用于制冷，可能散热不足，请检查压差和高压侧换热器', '增加散热', 'heat_exchanger']
  if (b.type === 'heat_exchanger' && b.isolated && (!b.channels?.[0] || !b.channels[1]))
    return [
      b.stateTag.includes('共用') ? b.stateTag : '南北、东西各接一对同压级管道，两路都要有压差',
      '检查接口',
      'ports',
    ]
  if ((b.type === 'electrolyzer' || b.type === 'cell') && b.stateTag?.includes('电压不足'))
    return [b.stateTag + '，调高外加电压', '设备参数', 'info']
  if (b.type === 'turbine' && /背压|排气侧/.test(b.stateTag ?? ''))
    return [b.stateTag + '，检查前方管道或接入低压储罐', '铺管道', 'pipe']
  if (b.type === 'electrolyzer' && /缓冲堵塞|出口/.test(b.stateTag ?? ''))
    return [b.stateTag + '，检查出气方向和下游容量', '检查接口', 'ports']
  if (b.type === 'cell' && b.circuit === 'grid' && b.stateTag?.includes('等待负载'))
    return ['电网暂无缺口，接入用电设备才能外供', '设备参数', 'info']
  if (b.type === 'furnace' && b.thermal?.flue) {
    const flue = b.thermal.flue
    if (flue.blocked && !b.legacy && !b.ducted && b.fuelInDir < 0)
      return ['烟气受阻，检查共用流出口、背压和周围空气', '检查接口', 'ports']
    if (flue.blocked) return ['烟气背压高，检查排气口和厂房顶窗', '查气压', 'air']
    if ((flue.supply ?? 1) < 0.99)
      return flue.ducted
        ? ['火箱供氧不足，检查供风管进气量和氧含量', '检查接口', 'ports']
        : ['火箱氧分压偏低，补充新鲜气体或开顶窗', '查空气', 'air']
  }
  if ((b.type === 'intake' || b.type === 'vent') && ui.selectedCell) {
    const { x, y } = ui.selectedCell
    const message = intakeWarning(game, b, x, y)
    if (message) return [message, '查空气', 'air']
  }
  if (isChamber(b) || isTankBuilding(b)) {
    const r = b.thermal
    if (r?.limit === 'contact') return ['接触条件不足，检查介质和接触面', '检查接口', 'ports']
    if (r?.limit === 'equilibrium') return ['接近平衡，分离产物或改变温压', '检查接口', 'ports']
    if (r?.limit === 'slow') return ['补热至 ' + r.threshold + '°C 可恢复全速', '铺导热管', 'heat_pipe']
    if (r?.limit === 'cold')
      return ['补热至 ' + r.threshold + '°C 以上，或用导热管接入余热', '铺导热管', 'heat_pipe']
    if (r?.limit === 'pressure')
      return ['补气至 ' + r.threshold + ' bar，检查背压和泄压口', '检查接口', 'ports']
    if (r?.limit === 'output') return ['产物积压，检查出口和下游容量', '检查接口', 'ports']
    if (isChamber(b) && b.portWarn) return ['调整产物出口配置', '检查接口', 'ports']
  }
  const kw = b.type === 'smelter' && b.targetTempC === 0 ? 0 : getBuildingPowerDemand(b)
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
