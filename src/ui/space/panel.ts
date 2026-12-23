import { feed, feeds } from './materials'
import { game } from '@/app/session'
import { faceNames, fittings, formatLevel, plates } from '@/data/structure'
import { SPACE_BACKUP_KEY } from '@/persistence/local'
import { panelAt } from '@/world/space/geometry'
import { element } from '../dom'
import { workshop as ws } from './state'
import { drawSlice } from './section'
import { refreshProbe, selectedId } from './probe'
import { experiments, LAB_BACKUP } from './samples'
import { editing } from './editor'

const choice = (k: string, val: string, label: string, active: boolean) =>
  '<button data-' + k + '="' + val + '" aria-pressed="' + active + '">' + label + '</button>'
const faces = () =>
  '<div class="z-faces">' +
  faceNames
    .map((label, i) => {
      const id = selectedId(),
        p = id < 0 ? null : panelAt(game.world.space, id, i as typeof ws.dir)
      return choice(
        'face',
        String(i),
        label + (p ? '<i style="background:' + plates[p.material].color + '"></i>' : ''),
        i === ws.dir,
      )
    })
    .join('') +
  '</div>'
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
const layers = () => number('zLayers', ws.tool === 'dig' ? '向下层数' : '向上层数', ws.layers, 1, 17)
const tools = (entries: string[][]) =>
  '<div class="z-row">' +
  entries.map(([key, label]) => choice('tool', key!, label!, ws.tool === key)).join('') +
  '</div>'
const options = (items: Record<string, { name: string }>, selected: string) =>
  Object.entries(items)
    .map(
      ([key, m]) =>
        '<option value="' + key + '" ' + (key === selected ? 'selected' : '') + '>' + m.name + '</option>',
    )
    .join('')

function parts() {
  const plate = ws.tool === 'panel'
  const fit = plate && ws.fitting !== 'wall'
  const fields = plate || ws.tool === 'shell'
  const height = fit && ws.dir < 4 && ['valve', 'outlet', 'inlet'].includes(ws.fitting)
  const selected = selectedId()
  const prior = selected >= 0 && panelAt(game.world.space, selected, ws.dir)
  return (
    tools([
      ['panel', '铺板 / 接口'],
      ['shell', '围合'],
      ['remove', '拆面'],
    ]) +
    (ws.tool === 'shell' ? '' : faces()) +
    (fields
      ? '<div class="z-row z-fields"><label>材料<select id="zMaterial">' +
        options(plates, ws.material) +
        '</select></label>' +
        (plate
          ? '<label>部件<select id="zFitting">' + options(fittings, ws.fitting) + '</select></label>'
          : layers()) +
        '</div>'
      : '') +
    (fit
      ? '<div class="z-row z-fields">' +
        number('zOpening', '开度 %', Number((ws.opening * 100).toFixed(3)), 0, 100, 0.01) +
        (height ? number('zHeight', '孔高 %', Number((ws.height * 100).toFixed(3)), 0, 100, 0.1) : '') +
        '<button data-open="0">关</button><button data-open="1">全开</button></div>'
      : '') +
    (plate || ws.tool === 'remove'
      ? '<div class="z-row z-fields">' +
        layers() +
        (height ? number('zSpan', '孔径 %', Number((ws.span * 100).toFixed(3)), 0, 100, 0.1) : '') +
        (plate ? number('zThickness', '厚度', ws.thickness, 0.25, 4, 0.25) : '') +
        '</div>'
      : '') +
    (prior && plate
      ? '<button class="z-link" id="zCopy">读取此面 · ' + fittings[prior.fitting].name + '　›</button>'
      : '') +
    '<div class="z-note">' +
    (plate
      ? fittings[ws.fitting].hint + (height ? '。孔径 0 为单点，宽孔按各层接触面积取液。' : '')
      : ws.tool === 'remove'
        ? '只拆选定的面，保留设备和库存。'
        : '拖选矩形生成底板、四壁和顶板。层数决定内高。') +
    '</div>'
  )
}

function samples() {
  let backup = false,
    migration = false
  try {
    backup = !!game.storage?.getItem(LAB_BACKUP)
    migration = !!game.storage?.getItem(SPACE_BACKUP_KEY)
  } catch {
    /* Storage notice is handled by the normal save path. */
  }
  return (
    '<div class="z-note">载入前自动备份当前工厂，切换实验保留原备份。</div>' +
    Array.from(
      experiments,
      ([i, { name, liters }]) =>
        '<button class="z-link" data-sample="' +
        i +
        '">' +
        name +
        ' <small>' +
        (liters ?? 1000).toLocaleString('zh-CN') +
        ' L/格</small>　›</button>',
    ).join('') +
    (backup ? '<button class="z-link" data-sample="3">返回实验前的工厂　›</button>' : '') +
    (migration ? '<button class="z-link" data-sample="4">恢复首次空间编辑前的旧档　›</button>' : '') +
    '<p class="z-note">键盘 · Page Up / Down 切层，Home 回地表，G 切投影，Z 开关工坊。暂停时施工可以撤销。</p>'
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
  if (ws.page === 'samples') return samples()
  if (ws.page === 'ground')
    return (
      tools([
        ['dig', '挖掘'],
        ['fill', '回填'],
        ['pour', '投料'],
      ]) +
      (ws.tool === 'pour'
        ? '<div class="z-fields z-feed">' + materialFields()
        : '<div class="z-row z-fields">' + layers()) +
      '</div>' +
      '<div class="z-note">' +
      (ws.tool === 'dig'
        ? '从地表下一层开挖。点按一格或拖出长方形。'
        : ws.tool === 'fill'
          ? '清空物质后回填，气体需要出口。'
          : game.runtime.creativeMode
            ? '点选空腔或池面，确认前可调整温度与投料量。'
            : '投料需创造模式。普通模式可接泵和进料口。') +
      '</div>'
    )
  if (ws.page === 'section')
    return (
      '<div class="z-row">' +
      choice('axis', 'x', '沿行 · X', ws.axis === 'x') +
      choice('axis', 'y', '沿列 · Y', ws.axis === 'y') +
      '</div><canvas id="zSlice" role="img" aria-label="只读剖面，点击切换至相应高度"></canvas><div class="z-note">点击剖面定位 · 色带为液层，斜纹为固体，金色为设备</div>'
    )
  if (ws.page === 'parts') return parts()
  return faces() + '<button id="zAdjust" class="z-link">编辑选中面　›</button><div id="zReading"></div>'
}

let next = 0
export function refreshWorkshop(time = 0) {
  if (!ws.open) return
  const s = game.world.space
  if (ws.undo && ws.undo.elapsed !== s.elapsed) ws.undo = null
  if (!ws.changed && time && time < next) return
  next = time + 250
  const f = ws.focus
  element('zLocation').textContent =
    ws.page === 'samples'
      ? '实验台'
      : formatLevel(game.world.level) + (f ? '　' + (f.x + 1) + ' , ' + (f.y + 1) : ' · 结构工坊')
  if (ws.changed) {
    for (const btn of document.querySelectorAll<HTMLElement>('#zTabs button'))
      btn.setAttribute('aria-pressed', String(btn.dataset.tab === ws.page))
    element('zLabs').setAttribute('aria-pressed', String(ws.page === 'samples'))
    const body = element('zBody')
    const old = body.scrollTop
    body.innerHTML = content()
    body.scrollTop = old
    ws.changed = false
  }
  const pv = ws.preview
  const status = element('zStatus')
  const edit = editing()
  status.classList.toggle('z-error', !!pv?.error || !!pv?.warning)
  status.hidden = !edit
  status.textContent =
    pv?.message ??
    (!s.enabled ? '首次施工将备份旧档并启用三维模拟' : null) ??
    (ws.undo
      ? '已施工 · 运行前可撤销'
      : game.runtime.paused
        ? '点按或拖选 · 暂停中可撤销'
        : '点按或拖选 · 暂停施工可撤销')
  element('zActions').hidden = !edit
  element('zUndo').hidden = !ws.undo
  element('zCancel', 'button').textContent = pv ? '取消' : '观察'
  const button = element('zConfirm', 'button')
  button.disabled = !pv?.count || pv.error
  button.textContent = ws.tool === 'pour' ? '确认投料' : '确认施工'
  if (ws.page === 'inspect') refreshProbe()
  if (ws.page === 'section' && ws.focus) drawSlice()
}
