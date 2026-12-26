import { CELL_L, L_PER_M3, METRIC } from '@/data/scale'
import { feed, feeds } from './materials'
import { game } from '@/app/session'
import { faceNames, fittings, formatLevel, plates } from '@/data/structure'
import { panelAt } from '@/world/space/geometry'
import { element } from '../dom'
import { workshop as ws } from './state'
import { drawSlice, sliceDetail } from './section'
import { refreshProbe, selectedId } from './probe'
import { toolMenu } from './toolMenu'
import { editing } from './editor'

import { isEarth } from '@/world/space/plan'
import { columnAt } from '@/world/space/surface'
import { heightOf, adjacent, buildingAt, cellId } from '@/world/space/geometry'
import { levelLabel, stamp, suspended, type Action } from './state'
import { glyph } from '../icons'
import { FLUIDS } from '@/data/fluids'

const names: Record<Action, string> = {
  dig: '向下挖掘',
  grade: '挖到指定层',
  tunnel: '掘进本层',
  dredge: '疏浚',
  fill: '回填',
  wall: '沿边建墙',
  rim: '沿矩形围墙',
  floor: '铺底板',
  post: '搭建支架',
  roof: '铺顶盖',
  panel: '编辑面板',
  remove: '拆除板件',
  pour: '投料',
}
const btn = (key: string, text: string) =>
  '<button class="z-link" data-act="' + key + '">' + text + '</button>'
const sub = (label: string, items: string) =>
  '<details><summary>' + label + '</summary>' + items + '</details>'
const metric = () => game.world.space.scale === METRIC
const depthUnit = () => (metric() ? ' m' : ' 层')
const holeUnit = () => (metric() ? ' cm' : '%')
const plane = () => formatLevel(ws.z)
function read() {
  const w = game.world
  const f = ws.focus!
  const c = columnAt(w, f.x, f.y, w.level, ws.reveal)
  const panel = ws.hit && panelAt(w.space, selectedId(), ws.dir)
  if (panel) {
    const wall = panel.fitting === 'wall'
    const title = wall
      ? plates[panel.material].name + (panel.dir < 4 ? '墙' : panel.dir === 4 ? '顶盖' : '底板')
      : fittings[panel.fitting].name
    const d = faceNames[panel.dir] + '面'
    const port = buildingAt(w, adjacent(w.space, panel.cell, panel.dir))
    const info = wall
      ? '从内向外'
      : (panel.dir < 4 ? '孔高 ' + Math.round(panel.height * 100) + holeUnit() + ' · ' : '') +
        (port ? '已接' : '未接')
    return {
      title,
      detail: plane() + ' · ' + d + ' · ' + info,
      primary: 'panel',
      label: wall ? '开孔' : '调节',
      icon: 'shape',
    }
  }
  const post = w.space.posts.get(cellId(f.x, f.y, w.level))
  if (post)
    return {
      title: '支架 · ' + formatLevel(w.level),
      detail: '柱脚 ' + formatLevel(post.foot) + (metric() ? ' · 两侧各 6 m' : ' · 两侧各 4 格'),
      primary: 'section',
      label: '看剖面',
      icon: 'section',
    }
  const pit = c.bed < 0
  if (c.liquid >= 0 && c.depth > 0) {
    const current = w.space.currents.get(c.liquid)
    const dir = current && current.rate > 0.01 ? '向' + faceNames[current.dir] : '静止'
    const kind = w.space.liquids.get(c.liquid)?.layers.at(-1)
    const name = kind ? (FLUIDS[Object.keys(kind.fluids)[0]!]?.name ?? '液体') : '水'
    return {
      title: name + '深 ' + (c.depth < 0.01 ? '<0.01' : Number(c.depth.toFixed(2))) + depthUnit(),
      detail: '底 ' + formatLevel(c.bed) + ' · ' + dir,
      primary: 'section',
      label: '看剖面',
      icon: 'section',
    }
  }
  if (c.drop !== undefined)
    return {
      title: '悬空液滴',
      detail: formatLevel(heightOf(c.drop)) + ' · 查看流向',
      primary: 'section',
      label: '看剖面',
      icon: 'section',
    }
  if (c.cut && w.level < 0)
    return {
      title: '地下岩壁',
      detail: plane() + ' · 保留上层',
      primary: 'tunnel',
      label: names.tunnel,
      icon: 'dig',
    }
  if (w.level > 0 && !c.cut)
    return {
      title: levelLabel(w.level),
      detail: '当前层 · ' + plane(),
      primary: 'floor',
      label: '铺底板',
      icon: 'shape',
    }
  return {
    title: c.cut ? '土丘' : pit ? '坑深 ' + -c.bed + depthUnit() : '平地',
    detail: pit ? '坑底 ' + formatLevel(c.bed) + ' · 干燥' : '地表 · 可施工',
    primary: 'dig',
    label: pit ? '挖深' : '挖掘',
    icon: 'dig',
  }
}
export function primary() {
  return read().primary
}
function menu() {
  const w = game.world
  const c = columnAt(w, ws.focus!.x, ws.focus!.y, w.level, ws.reveal)
  return toolMenu({
    wet: c.depth > 0,
    underground: w.level < 0 && c.cut,
    raised: w.level > 0 && !c.cut && !c.depth,
    panel: ws.hit,
    creative: game.runtime.creativeMode,
    cover: w.space.panels.size > 0,
    reveal: ws.reveal,
  })
}
function number(name: string, label: string, value: number, min: number, max: number, step = 1) {
  return (
    '<label>' +
    label +
    '<input id="' +
    name +
    '" type="number" inputmode="' +
    (step < 1 ? 'decimal' : 'numeric') +
    '" value="' +
    value +
    '" min="' +
    min +
    '" max="' +
    max +
    '" step="' +
    step +
    '"></label>'
  )
}
const options = (items: Record<string, { name: string }>, selected: string) =>
  Object.entries(items)
    .map(
      ([key, m]) =>
        '<option value="' + key + '" ' + (key === selected ? 'selected' : '') + '>' + m.name + '</option>',
    )
    .join('')

function params() {
  const s = game.world.space
  const t = ws.tool
  if (t === 'post')
    return (
      number('zPlane', '柱顶标高', ws.z, s.minZ, s.maxZ) +
      (metric()
        ? '<p class="z-note">自动落柱 · 两侧各 4 格（6 m）· 柱距最多 7 格（10.5 m）</p>'
        : '<p class="z-note">自动延伸至承重面 · 两侧各支撑 4 格 · 柱距最多 7 格</p>')
    )
  if (t === 'pour') return materialFields()
  if (t === 'grade') return number('zGoal', '目标层', ws.target, s.minZ, s.maxZ)
  if (isEarth(t)) {
    const max = t === 'fill' ? s.maxZ - s.minZ + 1 : 1 - s.minZ + Math.max(game.world.level, 0)
    return (
      '<div class="z-row">' +
      number('zLayers', t === 'fill' ? '回填层数' : metric() ? '下挖深度 m' : '下挖深度', ws.layers, 1, max) +
      '<input aria-label="层数刻度" id="zRange" type="range" value="' +
      ws.layers +
      '" min="1" max="' +
      max +
      '" step="1"></div>'
    )
  }
  const plate = t === 'panel',
    side = ws.dir < 4,
    fit = plate && ws.fitting !== 'wall'
  const connection = fit && ['inlet', 'outlet', 'valve'].includes(ws.fitting)
  const choice = (id: string, label: string, items: string) =>
    '<label>' + label + '<select id="' + id + '">' + items + '</select></label>'
  const material =
    choice('zMaterial', '板材', options(plates, ws.material)) +
    number('zThickness', '厚度', ws.thickness, 0.25, 4, 0.25)
  const z = number('zPlane', '所在层', ws.z, s.minZ, s.maxZ)
  const prop = number('zLayers', '墙高', ws.layers, 1, s.maxZ - s.minZ + 1)
  if (!plate)
    return '<div class="z-fields">' + material + z + (['wall', 'rim'].includes(t) ? prop : '') + '</div>'
  const pct = (x: number) => Number((x * 100).toFixed(3))
  return (
    choice('zFitting', '面板用途', options(fittings, ws.fitting)) +
    '<p class="z-note">' +
    fittings[ws.fitting].hint +
    '</p>' +
    (connection
      ? '<div class="z-fields">' +
        number('zOpening', '开度 %', pct(ws.opening), 0, 100, 0.01) +
        (side
          ? number('zHeight', metric() ? '中心高 cm' : '孔高 %', pct(ws.height), 0, 100, 0.1) +
            number('zSpan', metric() ? '开口高 cm' : '孔径 %', pct(ws.span), 0, 100, 0.1)
          : '') +
        '</div>'
      : '') +
    (fit && side ? btn('flip', '反向 · 改从另一侧接管') : '') +
    sub('板材与厚度', '<div class="z-fields">' + material + '</div>')
  )
}
function materialFields() {
  const f = feed()
  const groups = [
    ['liquid', '液体与溶液'],
    ['gas', '气体与蒸气'],
    ['solid', '固体与结晶'],
  ]
  const list = groups
    .map(
      ([id, label]) =>
        '<optgroup label="' +
        label +
        '">' +
        feeds
          .filter((m) => m.kind === id)
          .map(
            (m) =>
              '<option value="' +
              m.id +
              '" ' +
              (m.id === f.id ? 'selected' : '') +
              '>' +
              m.name +
              '</option>',
          )
          .join('') +
        '</optgroup>',
    )
    .join('')
  return (
    '<label class="z-material"><span><i class="z-chip" style="background:' +
    f.color +
    '"></i>物质</span><select id="zLiquid">' +
    list +
    '</select></label>' +
    '<div class="z-row">' +
    number('zLiters', f.kind === 'solid' ? '体积 L' : '注入量 ' + f.unit, ws.liters, 0.01, 1000000, 0.01) +
    number('zTemp', '温度 °C', ws.temperature, -273, f.kind === 'gas' ? 4000 : 10000, 0.01) +
    '</div>'
  )
}
function content() {
  if (ws.page === 'section') return '<canvas id="zSlice" role="img" aria-label="点击剖面定位高度"></canvas>'
  if (ws.sheet === 'probe') return '<div id="zReading"></div>'
  if (ws.sheet === 'faces')
    return (
      '<h3>选择交会的墙面</h3>' +
      ws.candidates
        .map(({ cell, dir }, i) => {
          const p = panelAt(game.world.space, cell, dir)!
          return btn(
            'face' + i,
            '<i class="z-mini" data-side="' +
              dir +
              '"></i>' +
              formatLevel(heightOf(cell)) +
              ' · ' +
              faceNames[dir] +
              '面 · ' +
              plates[p.material].name +
              ' ' +
              fittings[p.fitting].name,
          )
        })
        .join('')
    )
  if (ws.sheet === 'menu') return menu()
  if (ws.sheet === 'params') return params()
  return ''
}
function address() {
  const p = ws.preview!,
    t = ws.tool
  const dims = Math.abs(p.start.x - p.end.x) + 1 + ' × ' + (Math.abs(p.start.y - p.end.y) + 1)
  if (t === 'post') {
    const id = p.commands[0]?.cell
    const foot = id === undefined ? undefined : p.draft?.space.posts.get(id)?.foot
    return {
      title: '支架 × ' + p.count,
      params: '顶 ' + plane(),
      detail:
        p.count === 1 && foot !== undefined
          ? '柱脚 ' + formatLevel(foot) + ' · ' + (ws.z - foot) + depthUnit()
          : '可在液体中搭建',
      label: '架设',
    }
  }
  if (t === 'pour') return { title: '投料', params: feed().name, detail: plane(), label: '注入' }
  if (t === 'remove')
    return { title: '拆除' + faceNames[ws.dir] + '面', params: '', detail: plane(), label: '拆除' }
  if (isEarth(t))
    return {
      title: dims + ' 格',
      params: t === 'tunnel' ? '' : t === 'grade' ? formatLevel(ws.target) : ws.layers + depthUnit(),
      detail:
        metric() && p.count
          ? names[t] + ' · ' + ((p.count * CELL_L) / L_PER_M3).toLocaleString('zh-CN') + ' m³'
          : names[t] + ' · ' + p.count + ' 格',
      label:
        t === 'dredge'
          ? '疏浚'
          : p.water
            ? '确认引水'
            : t === 'fill'
              ? '回填'
              : t === 'tunnel'
                ? '掘进'
                : '开挖',
    }
  const fitting = t === 'panel'
  return {
    title: fitting ? fittings[ws.fitting].name : t === 'wall' && p.count <= 1 ? '贴边拖动可转角' : names[t],
    params: fitting ? '参数' : plates[ws.material].name,
    detail:
      plane() +
      ' · ' +
      (fitting
        ? faceNames[ws.dir] +
          '面' +
          (ws.dir < 4 && ws.fitting !== 'wall'
            ? ' · 孔高 ' + Number((ws.height * 100).toFixed(2)) + holeUnit()
            : '')
        : p.count + ' 块'),
    label: fitting ? '安装' : '铺设',
  }
}
function dock() {
  if (suspended())
    return {
      title: '选区已保留',
      detail: '施工层 · ' + formatLevel(ws.preview!.level),
      label: '回到选区',
      secondary: '取消',
    }
  if (ws.page === 'section')
    return {
      title: '剖面 · ' + (ws.axis === 'x' ? '东西' : '南北') + ' · ' + formatLevel(game.world.level),
      detail: sliceDetail(),
      label: '收起',
      secondary: '转向',
    }
  if (editing() && ws.preview) {
    const { cost } = ws.preview
    const a = address()
    return {
      ...a,
      label: a.label + (cost === 0 ? '' : cost > 0 ? ' $' + cost : ' +$' + -cost),
      secondary: '取消',
    }
  }
  const a = read()
  return { ...a, secondary: ws.undo ? '撤销' : '关闭' }
}
let next = 0
export function refreshWorkshop(time = 0) {
  if (!ws.open || !ws.focus) return
  if (ws.undo && ws.undo.stamp !== stamp()) ws.undo = null
  if (!ws.changed && time && time < next) return
  next = time + 240
  const body = element('zBody')
  if (ws.changed) {
    body.hidden = suspended() || (!ws.sheet && ws.page !== 'section')
    body.dataset.sheet = ws.page === 'section' ? 'section' : (ws.sheet ?? '')
    body.innerHTML = body.hidden ? '' : content()
    body.scrollTop = 0
    ws.changed = false
  }
  const a = dock()
  const pv = suspended() ? null : ws.preview
  const target = element('zTarget', 'button')
  target.setAttribute('aria-expanded', String(!body.hidden))
  const choosing = ws.sheet === 'menu'
  target.classList.toggle('z-tool-toggle', ws.page === 'inspect' && (!ws.sheet || choosing))
  if (target.classList.contains('z-tool-toggle'))
    target.setAttribute('aria-label', a.title + ' · ' + a.detail + (choosing ? ' · 收起工具' : ' · 打开工具'))
  else target.removeAttribute('aria-label')
  target.disabled = !!suspended() || ws.page === 'section'
  element('zLocation').textContent = a.title
  element('zDetail').textContent = a.detail
  const parameter = element('zParameter')
  const param = 'params' in a && a.params
  parameter.hidden = !param
  if (parameter.textContent !== (param || '')) parameter.textContent = param || ''
  parameter.setAttribute('aria-expanded', String(ws.sheet === 'params'))
  const ok = element('zConfirm', 'button')
  ok.hidden = choosing
  element('zDone').hidden = !choosing || !ws.undo
  ok.disabled = !!pv?.error
  ok.classList.toggle('z-risk', !!pv?.warning)
  const icon = 'icon' in a && a.icon
  const text = (icon ? glyph(icon, 19) : '') + a.label
  if (ok.dataset.content !== text) {
    ok.innerHTML = text
    ok.dataset.content = text
  }
  element('zRemove').hidden = ws.page !== 'inspect' || !ws.hit || !!ws.sheet
  const cancel = element('zCancel')
  cancel.hidden = false
  if (cancel.textContent !== a.secondary) cancel.textContent = a.secondary
  cancel.classList.toggle('is-close', a.secondary === '关闭')
  const status = element('zStatus')
  status.hidden = !pv?.message
  status.classList.toggle('z-error', !!pv?.error)
  status.textContent = pv?.message ?? ''
  if (!body.hidden && ws.sheet === 'probe') refreshProbe()
  if (!body.hidden && ws.page === 'section') drawSlice()
}
