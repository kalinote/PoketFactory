import { chemistryPanel, refreshChem } from './chemistry'
import { meterPanel, updateProcess, updateInlets } from './process'
import { inserts } from '@/data/interfaces'
import { portView } from '@/simulation/hydraulics/inspection'
import { CELL_L, L_PER_M3, METRIC } from '@/data/scale'
import { feed, feeds } from './materials'
import { game } from '@/app/session'
import { faceNames, fittings, formatLevel, plates } from '@/data/structure'
import { panelAt, naturalRock } from '@/world/space/geometry'
import { element } from '../dom'
import { workshop as ws } from './state'
import { drawSlice, sliceDetail } from './section'
import { refreshProbe, selectedId } from './probe'
import { refreshFlow, portMedia } from './hydraulics'
import { toolMenu } from './toolMenu'
import { editing } from './editor'

import { isEarth } from '@/world/space/plan'
import { terrainColumn } from '@/world/space/surface'
import { heightOf, adjacent, buildingAt, cellId } from '@/world/space/geometry'
import { followsFooting, stamp } from './state'
import { isSiteTool, siteTools, type SiteTool } from '@/data/tools'
import { toolArt } from './toolArt'
import { glyph } from '../icons'
import { FLUIDS } from '@/data/fluids'

const numPct = (n: number) => Number((n * 100).toFixed(2)) + '%'
function name(t: SiteTool) {
  return siteTools[t].name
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
  const c = terrainColumn(w, f.x, f.y, ws.follow, ws.reveal)
  const panel = ws.hit && panelAt(w.space, selectedId(), ws.dir)
  if (panel) {
    const wall = panel.fitting === 'wall'
    const title = wall
      ? plates[panel.material].name + (panel.dir < 4 ? '墙' : panel.dir === 4 ? '顶盖' : '底板')
      : fittings[panel.fitting].name
    const d = faceNames[ws.dir] + '面'
    const port = buildingAt(w, adjacent(w.space, panel.cell, panel.dir))
    const info = inserts[panel.fitting]
      ? panel.clog
        ? '堵塞 ' + Math.round(panel.clog * 100) + '%'
        : panel.pore
          ? panel.pore + ' μm · ' + Math.round(100 * panel.porosity!) + '%'
          : '双向留缝'
      : panel.fitting === 'charge'
        ? '外侧传送带决定进出'
        : panel.fitting === 'spill'
          ? '堰高 ' + numPct(panel.height) + ' · 开度 ' + numPct(panel.opening)
          : panel.fitting === 'valve'
            ? '开度 ' + Number((panel.opening * 100).toFixed(1)) + '%'
            : wall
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
  const rock = c.cut && naturalRock(w, c.floor)
  const signed = (n: number) => (n > 0 ? '+' : '') + n + depthUnit()
  return {
    title: rock ? '天然岩石' : c.cut ? '地层切面' : '地面 ' + signed(c.bed),
    detail: c.cut ? plane() + ' · 实体' : (!ws.follow ? formatLevel(w.level) + ' · ' : '') + '干燥',
    primary: 'section',
    label: '看剖面',
    icon: 'section',
  }
}
export function primary() {
  return read().primary
}
function menu() {
  const w = game.world
  return toolMenu({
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
    .filter(([key]) =>
      key === 'charge' ? ws.dir < 4 : key === 'riser' ? ws.dir >= 4 : key !== 'spill' || ws.dir !== 4,
    )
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
  if (isEarth(t)) {
    const max = s.maxZ - s.minZ + 1
    const mode = t === 'dig' ? btn('heightMode', ws.toHeight ? '改为按层数挖掘' : '挖到指定标高') : ''
    if (t === 'dig' && ws.toHeight) return number('zGoal', '目标标高', ws.target, s.minZ, s.maxZ) + mode
    return (
      '<div class="z-row">' +
      number('zLayers', t === 'fill' ? '填充层数' : metric() ? '下挖深度 m' : '下挖层数', ws.layers, 1, max) +
      '<input aria-label="层数刻度" id="zRange" type="range" value="' +
      ws.layers +
      '" min="1" max="' +
      max +
      '" step="1"></div>' +
      mode
    )
  }
  const plate = t === 'panel',
    side = ws.dir < 4,
    fit = plate && ws.fitting !== 'wall'
  const driven =
    plate && (ws.fitting === 'valve' || ws.fitting === 'heat') && panelAt(s, selectedId(), ws.dir)?.control
  const insert = plate ? inserts[ws.fitting] : undefined
  const connection = insert || (fit && ['inlet', 'outlet', 'tap', 'valve', 'spill'].includes(ws.fitting))
  const choice = (id: string, label: string, items: string) =>
    '<label>' + label + '<select id="' + id + '">' + items + '</select></label>'
  const material =
    choice('zMaterial', '板材', options(plates, ws.material)) +
    number('zThickness', '厚度', ws.thickness, 0.25, 4, 0.25)
  const z = number(
    'zPlane',
    followsFooting() && !ws.preview ? '随地面 · 可指定层' : '所在层',
    ws.z,
    s.minZ,
    s.maxZ,
  )
  const prop = number('zLayers', '墙高', ws.layers, 1, s.maxZ - s.minZ + 1)
  if (!plate)
    return '<div class="z-fields">' + material + z + (['wall', 'rim'].includes(t) ? prop : '') + '</div>'
  const pct = (x: number) => Number((x * 100).toFixed(3))
  const controls =
    (driven && (!driven.manual || driven.logic)
      ? '<p class="z-note">自动调节中 · 手动接管后可调开度</p>'
      : number('zOpening', '开度 %', pct(ws.opening), 0, 100, 0.01)) +
    (ws.fitting === 'spill' || insert?.raised
      ? number(
          'zHeight',
          (insert?.raised ? '管口高' : '堰高') + (metric() ? ' cm' : ' %'),
          pct(ws.height),
          0,
          100,
          0.01,
        )
      : side
        ? number('zHeight', metric() ? '中心高 cm' : '孔高 %', pct(ws.height), 0, 100, 0.1) +
          number('zSpan', metric() ? '开口高 cm' : '孔径 %', pct(ws.span), insert ? 0.1 : 0, 100, 0.1)
        : '')
  return (
    choice('zFitting', '面板用途', options(fittings, ws.fitting)) +
    '<p class="z-note">' +
    fittings[ws.fitting].hint +
    (connection || ws.fitting === 'pipe' ? '<br><strong id="zMedia"></strong>' : '') +
    '</p>' +
    (connection
      ? '<div class="z-fields">' +
        (insert?.pore
          ? number('zPore', '孔径 μm', ws.pore ?? insert.pore, 1, 10000, 1) +
            number('zPorosity', '开孔率 %', pct(ws.porosity ?? insert.porosity), 0, 100, 0.1)
          : '') +
        (insert?.pore ? '' : controls) +
        '</div>'
      : '') +
    (fit && !insert ? btn('flip', side ? '反向 · 改从另一侧接管' : '反向 · 切换层间板的内外侧') : '') +
    (insert?.pore ? sub('开度与位置', '<div class="z-fields">' + controls + '</div>') : '') +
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
  if (ws.page === 'section')
    return '<canvas id="zSlice" role="img" aria-label="点击剖面定位高度"></canvas><div id="zStage" hidden></div><button class="spill-guide" hidden id="zSill" data-act="sill"></button>'
  if (ws.sheet === 'probe')
    return chemistryPanel(selectedId()) + meterPanel(selectedId()) + '<div id="zReading"></div>'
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
      label: '建造',
    }
  }
  if (t === 'pour') return { title: '投料', params: feed().name, detail: plane(), label: '注入' }
  if (t === 'remove')
    return { title: '拆除' + faceNames[ws.dir] + '面', params: '', detail: plane(), label: '拆除' }
  if (isEarth(t))
    return {
      title: dims + ' 格',
      params: ws.toHeight ? formatLevel(ws.target) : ws.layers + depthUnit(),
      detail:
        metric() && p.count
          ? name(t) + ' · ' + ((p.count * CELL_L) / L_PER_M3).toLocaleString('zh-CN') + ' m³'
          : name(t) + ' · ' + p.count + ' 格',
      label: name(t),
    }
  const fitting = t === 'panel'
  return {
    title: fitting ? fittings[ws.fitting].name : t === 'wall' && p.count <= 1 ? '贴边拖动可转角' : name(t),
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
    label: fitting ? '安装' : '建造',
  }
}
function dock() {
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
  if (editing() && isSiteTool(ws.tool)) {
    const tool = ws.tool
    const dir = tool === 'wall' ? ' · ' + faceNames[ws.dir] : ''
    const params = isEarth(tool)
      ? ws.toHeight
        ? formatLevel(ws.target)
        : ws.layers + depthUnit()
      : tool === 'post'
        ? '顶 ' + plane()
        : plates[ws.material].name
    const detail = isEarth(tool)
      ? ws.toHeight
        ? '挖至目标标高'
        : '点按或拖动框选'
      : tool === 'post'
        ? '自动向下落柱'
        : (followsFooting() ? '随地面' : plane()) +
          ' · ' +
          (tool === 'wall' || tool === 'rim' ? ws.layers + depthUnit() : '拖动铺面')
    return { title: name(tool) + dir, params, detail, label: '', secondary: ws.undo ? '撤销' : '' }
  }
  const a = read()
  return { ...a, secondary: ws.undo ? '撤销' : '关闭' }
}
let next = 0
export function refreshWorkshop(time = 0) {
  if (!ws.open || (!ws.focus && !editing())) return
  if (ws.undo && ws.undo.stamp !== stamp()) ws.undo = null
  if (!ws.changed && time && time < next) return
  next = time + 240
  const body = element('zBody')
  if (ws.changed) {
    body.hidden = !ws.sheet && ws.page !== 'section'
    body.dataset.sheet = ws.page === 'section' ? 'section' : (ws.sheet ?? '')
    body.innerHTML = body.hidden ? '' : content()
    if (ws.sheet === 'probe') updateInlets(selectedId())
    body.scrollTop = 0
    ws.changed = false
  }
  const medium = body.querySelector('#zMedia')
  if (medium && ws.focus) {
    const draft = ws.preview?.draft && panelAt(ws.preview.draft.space, selectedId(), ws.dir)
    medium.textContent =
      portMedia(selectedId(), ws.dir, ws) +
      (draft && inserts[draft.fitting]
        ? ' · 净开口 ' + (portView(game, draft).area ?? 0).toFixed(3) + ' m²'
        : '')
  }
  const a = dock()
  const pv = ws.preview
  const target = element('zTarget', 'button')
  target.setAttribute('aria-expanded', String(!body.hidden))
  const choosing = ws.sheet === 'menu'
  target.classList.toggle('z-tool-toggle', ws.page === 'inspect' && (!ws.sheet || choosing))
  if (target.classList.contains('z-tool-toggle'))
    target.setAttribute('aria-label', a.title + ' · ' + a.detail + (choosing ? ' · 收起工具' : ' · 打开工具'))
  else target.removeAttribute('aria-label')
  target.disabled = ws.page === 'section'
  const site = editing() && isSiteTool(ws.tool) ? ws.tool : null
  const inventory = element('zInventory')
  inventory.hidden = !site || !!pv
  element('zWorkshop').dataset.tool = site ?? ''
  if (site && inventory.dataset.icon !== site) {
    inventory.innerHTML = toolArt(site)
    inventory.dataset.icon = site
  }
  element('zSpin').hidden = site !== 'wall' || !!pv
  element('zLocation').textContent = a.title
  element('zDetail').textContent = a.detail
  const parameter = element('zParameter')
  const param = 'params' in a && a.params
  parameter.hidden = !param
  if (parameter.textContent !== (param || '')) parameter.textContent = param || ''
  parameter.setAttribute('aria-expanded', String(ws.sheet === 'params'))
  const ok = element('zConfirm', 'button')
  ok.hidden = choosing || !a.label
  element('zDone').hidden = !site && !(ws.page === 'inspect' && ws.undo)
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
  cancel.hidden = !a.secondary
  if (cancel.textContent !== a.secondary) cancel.textContent = a.secondary
  cancel.classList.toggle('is-close', a.secondary === '关闭')
  const status = element('zStatus')
  status.hidden = !pv?.message
  status.classList.toggle('z-error', !!pv?.error)
  status.textContent = pv?.message ?? ''
  refreshFlow(selectedId())
  if (!body.hidden && ws.sheet === 'probe') {
    refreshProbe()
    refreshChem(selectedId())
  }
  if (!body.hidden && (ws.page === 'section' || ws.sheet === 'probe')) updateProcess(selectedId())
  if (!body.hidden && ws.page === 'section') drawSlice()
}
