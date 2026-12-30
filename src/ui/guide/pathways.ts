import { game } from '@/app/session'
import { isActuator } from '@/simulation/fluid/control'
import { createBuilding } from '@/buildings/factory'
import { BUILDING_NAMES, isBuildable, type BuildingId } from '@/data/buildings'
import { splitPaths, splitStage } from '@/data/electrochem'
import { motors } from '@/data/components'
import { FLUIDS } from '@/data/fluids'
import { faceNames } from '@/data/structure'
import { ELECTROLYZER_WATER_LS } from '@/data/balance'
import { materialName, reachable, routes, type Route } from '@/progression/routes'
import { rotate } from '@/core/directions'
import { PORT_MACHINE_META } from '@/ui/ports/layout'
import type { GuideRecipe } from './recipeCatalog'

const button = (id: BuildingId) => '<button data-build="' + id + '">选用' + BUILDING_NAMES[id] + ' ›</button>'
const link = (key: string) =>
  key.startsWith('crystal_')
    ? '晶体 · ' + materialName(key.slice(8))
    : '<button data-to-wiki="' +
      (FLUIDS[key] ? 'fl_' : 'it_') +
      key +
      '">' +
      materialName(key) +
      ' ›</button>'
export function routeText(key: string) {
  const list = routes(game),
    cost = reachable(list)
  const rank = (r: Route) => Math.max(0, ...r.from.map((k) => cost.get(k) ?? Infinity))
  const into = list.filter((r) => r.to.includes(key)).sort((a, b) => rank(a) - rank(b))
  // Longer independent routes are alternatives, not necessarily recycles.
  const downstream = new Set([key])
  for (const input of downstream)
    for (const route of list) if (route.from.includes(input)) for (const k of route.to) downstream.add(k)
  const uses = list.filter((r) => r.from.includes(key) || r.catalyst === key)
  function card(r: Route, out: boolean) {
    const required = r.from.filter((k) => !cost.has(k))
    const recycled = r.from.filter(
      (k) => downstream.has(k) && cost.has(key) && cost.get(k)! >= cost.get(key)!,
    )
    const text = required.length
      ? '缺少外部来源 · ' + required.map(materialName).join('、') + '。循环不能自行启动。'
      : out && recycled.length
        ? '回流引用 · 先由独立路线提供 ' + recycled.map(materialName).join('、')
        : ''
    const tag = r.catalyst === key ? '催化' : !out ? '消耗' : r.to.indexOf(key) > 0 ? '副产' : '获得'
    const coproducts = r.to.filter((k) => k !== key)
    const path = splitPaths.find((p) => p.guideId === r.recipe)
    return (
      '<section class="route-entry"><strong>' +
      tag +
      ' · ' +
      r.title +
      '</strong><p>' +
      r.hint +
      '</p>' +
      (text ? '<small>' + text + '</small>' : '') +
      (path ? ports('cell', 1, path.guideId) : '') +
      (out && coproducts.length
        ? '<small>同时收集 ' + coproducts.map(materialName).join('、') + '，出口留出容量。</small>'
        : '') +
      '<div class="link-strip">' +
      (out ? r.from : r.to).map(link).join('') +
      (path ? '' : button(r.tool)) +
      '</div></section>'
    )
  }
  const transport = FLUIDS[key] ? '管道输送 · 储罐缓冲' : '传送带输送 · 缓存箱暂存'
  return (
    '<div class="route-guide"><h3>怎么获得</h3>' +
    (into[0] ? card(into[0], true) : '当前无可用来源') +
    (into.length > 1
      ? '<details><summary>其他路线 · ' +
        (into.length - 1) +
        '</summary>' +
        into
          .slice(1)
          .map((r) => card(r, true))
          .join('') +
        '</details>'
      : '') +
    '<details><summary>用在哪里 · ' +
    uses.length +
    '</summary>' +
    uses.map((r) => card(r, false)).join('') +
    '</details><small>' +
    transport +
    ' · 入库不计交付</small></div>'
  )
}
export function ports(key: string, d = 1, pathId?: string) {
  if (!isBuildable(key)) return ''
  const b = createBuilding(key, d)
  const path = key === 'cell' ? (splitPaths.find((p) => p.guideId === pathId) ?? splitPaths[0]) : undefined
  const front = faceNames[d],
    side = faceNames[rotate(d)],
    back = faceNames[rotate(d, 2)]
  const text = path
    ? '全部 → 电力 → 电化学槽 → 外加电解 → 分极集气<br>' +
      back +
      '进' +
      path.feedName +
      ' → ' +
      front +
      '收' +
      path.negative +
      ' · ' +
      side +
      '收' +
      path.positive +
      '<br>电网 ' +
      motors.electrolyzer.ratedKW +
      ' kW · ' +
      splitStage.volts +
      ' V · 上限 ' +
      ELECTROLYZER_WATER_LS +
      ' L/s<br>两路各接空管。共室会混合产气。'
    : (PORT_MACHINE_META[key]?.sub ??
      (key === 'membrane'
        ? back + '进气 · ' + front + '与' + side + '分流'
        : key === 'pump' || key === 'miner' || key === 'intake'
          ? front + '侧输出'
          : key === 'compressor' || key === 'valve' || key === 'regulator' || key === 'steam_trap'
            ? back + '进 → ' + front + '出'
            : '按接口图连接'))
  return (
    '<div class="port-guide" data-orient="' +
    d +
    '"><p>' +
    text +
    (isActuator(b) ? '<br>设备参数 → 自动控制 → 添加条件' : '') +
    '</p><div class="link-strip"><button data-turn="' +
    key +
    '" data-path="' +
    (pathId ?? '') +
    '">↻ 朝' +
    front +
    '</button>' +
    button(key) +
    (isActuator(b) ? '<button data-to-structure="guard">组合控制 ›</button>' : '') +
    (key === 'hydro_turbine' ? '<button data-to-structure="12">小水电 ›</button>' : '') +
    '</div></div>'
  )
}
export function equipment(r: GuideRecipe) {
  const path = splitPaths.find((p) => p.guideId === r.id)
  if (path) return ports('cell', 1, r.id)
  const rule = r.rule
  if (!rule) return ''
  const tools: BuildingId[] = rule.spatial ? ['heat_pipe', 'pipe'] : ['smelter']
  if (rule.heatPerBatch < 0) tools.push('furnace')
  if (rule.heatPerBatch > 0) tools.push('heat_exchanger')
  return (
    '<div class="link-strip">' +
    tools.map(button).join('') +
    (rule.spatial ? '<button data-to-structure="convert">空间反应与料床 ›</button>' : '') +
    '</div>'
  )
}
