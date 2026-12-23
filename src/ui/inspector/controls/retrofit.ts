import { game } from '@/app/session'
import type { Building } from '@/core/types/building'
import { retrofit, retrofitPlan } from '@/persistence/retrofit'
import { showToast, updateHUD } from '@/ui/hud'
import { ui } from '@/ui/state'
import type { ControlContext } from './context'

function impact(b: Building) {
  switch (b.type) {
    case 'coal_gen':
      return '保留燃烧进度与燃料。另建火炉，独立进煤、进水，蒸汽接气轮机，尾汽接排气口。'
    case 'gas_sep':
      return '另接压缩机和膜分离器。渗透气与滞留气各占一条管，出口纯度随工况变化。'
    case 'electrolyzer':
      return '另建电化学槽，选择外加电解和分极集气。确认两极接管后再调高电压。'
    case 'intake':
      return '改为按当地比例进气。反应腔要排走氮气等尾气，原环境鼓风模式保留。'
    case 'regulator':
      return '改为只节流，停止发电。需要低温膨胀时可另建带膨胀级的气轮机或水轮机。'
    case 'cell':
      return '改为按电网负载发电，原开路状态保留。新增外加电解与分极集气。'
    case 'assembler':
      return '后续来料检查材质和强度。机加工齿轮保留材料记录。'
    case 'bottler':
      return '只接收低压流体，卸料受封罐压力限制。建议先排空旧库存。'
    case 'hydro_turbine':
    case 'steam_trap':
      return '排液需要低压管、储罐或水域，排向空地会积液。'
    default:
      return '整座容器及扩展口一起改造。原自动分离停止，流体白名单改为整股放行，默认纯度 100%。请检查混气与排气出口。'
  }
}

export function addRetrofit(b: Building, { x, y, controls, refresh }: ControlContext) {
  const preview = document.createElement('details')
  preview.className = 'retrofit'
  const summary = document.createElement('summary')
  summary.textContent = '旧版运行 · 查看改造影响'
  preview.appendChild(summary)
  const plan = retrofitPlan(game, { x, y, b })
  const text = document.createElement('p')
  text.textContent = impact(b)
  const links = document.createElement('p')
  links.textContent = '相邻连接 · ' + (plan.links.join('，') || '无')
  const action = document.createElement('button')
  action.className = 'mini-btn'
  action.textContent = plan.convertible ? '备份并改造这' + plan.tiles.length + '格' : '仅备份，保留原机'
  action.onclick = () => {
    showToast(retrofit(game, { x, y, b }))
    ui.portSignature = ''
    updateHUD()
    refresh()
  }
  const hint = document.createElement('p')
  hint.textContent = '只保留最近一次本机备份。可在存档面板导出或恢复。'
  preview.append(text, links, action, hint)
  controls.prepend(preview)
}
