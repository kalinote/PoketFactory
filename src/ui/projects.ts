import { game } from '@/app/session'
import type { Project, Study } from '@/core/types/engineering'
import { formatPower } from '@/core/format'
import { faceNames, formatLevel } from '@/data/structure'
import { projects, startStudy, stopStudy, studyReading } from '@/progression/engineering'
import { buildingAt, cellId, siteOf, solid } from '@/world/space/geometry'
import { terrainColumn } from '@/world/space/surface'
import { element } from './dom'
import { showToast } from './hud'
import { workshop } from './space/state'
import { visibleMachine } from './space/target'
import { actionButton, beginSelection, endSelection, header, locate } from './selection'
import { selectTool } from './toolbar'
import { ui } from './state'

const rules: Record<Project, string> = {
  intake: '池区连续 3 秒有外部净流入',
  gravity: '自流 5 秒，管路供液需超过管存',
  flood: '记录 2 秒基线。加流 10% 后，持续泄流并保持厂区干燥 5 秒',
  boiler: '有负载持续产汽 120 秒，其间断供 10 秒后恢复补给',
  wheel: '带载净输出为正，持续 5 秒。计入管路增压与选定的回水泵',
}

const num = (n: number, d = 1) => Number(n.toFixed(d)).toLocaleString('zh-CN', { maximumFractionDigits: d })
let shown: Project | undefined
let next = 0

function summary(p: Study) {
  const data = studyReading(p)
  if (!data) return ''
  const q = num(data.flow ?? 0, 2) + ' L/s'
  if (p.kind === 'wheel')
    return (
      q +
      ' · 实用 ' +
      formatPower(data.load ?? 0) +
      ' · 抬升 ' +
      formatPower(data.cost ?? 0) +
      ' · 净 ' +
      num(p.netKJ, 2) +
      ' kJ'
    )
  if (p.kind === 'boiler')
    return (
      '液深 ' +
      num(data.depth ?? 0, 4) +
      ' m · 供水 ' +
      q +
      ' · 断供 ' +
      num(p.gap) +
      ' s' +
      (p.steam ? ' · ' + num((p.liters * 1000) / p.steam, 3) + ' L / 千 SL' : '')
    )
  if (p.kind === 'flood')
    return '基线 ' + num(p.baseline) + ' · 进 ' + q + ' · 泄 ' + num(data.out ?? 0) + ' L/s'
  const from =
    data.dir === 'pipe'
      ? '管口'
      : data.dir === 'source'
        ? '水源'
        : data.dir !== undefined
          ? faceNames[data.dir] + '侧'
          : ''
  return (
    (from ? '来自' + from + ' · ' : '') +
    q +
    ' · ' +
    num(p.liters) +
    ' L' +
    (data.volume ? ' / 管存 ' + num(data.volume) + ' L' : '')
  )
}
function current() {
  const studies = game.progress.studies
  return studies?.find((p) => p.kind === shown) ?? studies?.[0]
}

export function refreshProjects(time = 0) {
  if (!game.progress.studies?.length && shown === undefined) return
  if (time && time < next) return
  next = time + 250
  const card = element('engineeringCard', 'button')
  const p = current()
  card.hidden = !p
  shown = p?.kind
  if (!p) return
  const def = projects[p.kind]
  const title = def.name + (p.done ? ' · 已达成' : ' · ' + num(p.seconds) + '/' + def.seconds + ' s')
  card.querySelector('strong')!.textContent = title
  card.querySelector('small')!.textContent = studyReading(p)?.status ?? '点击查看测点'
  card.style.setProperty('--progress', Math.min(100, (p.seconds / def.seconds) * 100) + '%')
  card.onclick = () => inspect(p)
}

function inspect(p: Study) {
  selectTool('pan')
  const { state, dock } = beginSelection(refreshProjects)
  const menu = document.createElement('select')
  menu.setAttribute('aria-label', '已追踪工程')
  for (const study of game.progress.studies ?? [])
    menu.add(new Option(projects[study.kind].name + (study.done ? ' · 已达成' : ''), study.kind))
  menu.value = p.kind
  menu.onchange = () => {
    shown = menu.value as Project
    endSelection()
    inspect(current()!)
  }
  const note = document.createElement('small')
  note.textContent = rules[p.kind]
  const status = document.createElement('strong')
  const figures = document.createElement('small')
  const time = document.createElement('small')
  const buttons = document.createElement('div')
  buttons.className = 'wire-actions'
  const focus = () => siteOf(studyReading(p)?.focus ?? p.points[0]!)
  state.update = () => {
    const sample = studyReading(p)
    status.textContent = sample?.status ?? '等待模拟继续'
    figures.hidden = !sample
    figures.textContent = summary(p)
    time.textContent = '连续 ' + num(p.seconds) + ' 秒 · 最长 ' + num(p.best) + ' 秒'
    state.marks = p.points.map((id, i) => ({ ...siteOf(id), label: pinName(p.kind, i) }))
    if (sample && !p.points.includes(sample.focus))
      state.marks.push({ ...focus(), label: '检查这里', bad: true })
  }
  buttons.append(
    actionButton('取消追踪', () => {
      stopStudy(game, p.kind)
      game.emit({ type: 'save' })
      endSelection()
    }),
    actionButton('重选位置', () => {
      endSelection()
      chooseStudy(p.kind)
    }),
    actionButton('定位', () => locate(focus()), 'wire-confirm'),
  )
  dock.replaceChildren(header('工程目标'), menu, note, status, figures, time, buttons)
  state.update()
  locate(focus())
}

function pinName(kind: Project, i: number) {
  if (kind === 'wheel') return i ? '回水泵' : '水轮'
  if (kind === 'boiler') return '液深测点'
  if (kind === 'flood') return ['进水', '泄流', '保护区', '对角'][i]!
  return i ? '对角' : '接收处'
}

export function chooseStudy(kind: Project) {
  if (workshop.preview || ui.pendingRoute) return showToast('先完成或取消当前施工预览')
  selectTool('pan')
  const { state, dock } = beginSelection(refreshProjects)
  const def = projects[kind]
  const points: number[] = []
  const line = document.createElement('div')
  line.className = 'project-pick'
  const step = document.createElement('strong')
  const note = document.createElement('small')
  const fields = document.createElement('div')
  fields.className = 'project-fields'
  const low = input('最低液深', 0.001)
  const high = input('最高液深', 0.98)
  function input(name: string, value: number) {
    const label = document.createElement('label')
    label.textContent = name + ' m'
    const n = document.createElement('input')
    n.type = 'number'
    n.min = '0'
    n.max = '65'
    n.step = 'any'
    n.inputMode = 'decimal'
    n.value = String(value)
    n.setAttribute('aria-label', name)
    label.append(n)
    fields.append(label)
    return n
  }
  const back = actionButton('上一步', () => {
    points.pop()
    render()
  })
  const start = actionButton(
    '开始追踪',
    () => {
      const target = startStudy(game, kind, points, low.valueAsNumber, high.valueAsNumber)
      if (!target) return showToast('请检查测点与液深范围')
      shown = target.kind
      game.emit({ type: 'save' })
      endSelection()
    },
    'wire-confirm',
  )
  const buttons = document.createElement('div')
  buttons.className = 'wire-actions'
  buttons.append(back, start)
  line.append(step, note)
  dock.replaceChildren(header(def.name), line, fields, buttons)
  function render() {
    const count = points.length
    const ready = count >= def.steps.length
    const point = ready ? siteOf(points.at(-1)!) : null
    const address = point ? formatLevel(point.z) + ' (' + (point.x + 1) + ', ' + (point.y + 1) + ')' : ''
    step.textContent = ready ? pinName(kind, count - 1) + ' ' + address : def.steps[count]!
    note.textContent =
      ready && count === def.steps.length && kind !== 'boiler'
        ? kind === 'wheel'
          ? '有独立回水泵时，请再点选该泵'
          : '可直接追踪单格，也可再点对角圈定范围'
        : rules[kind]
    fields.hidden = !ready || kind !== 'boiler'
    start.hidden = !ready
    back.hidden = !count
    buttons.hidden = !count
    state.marks = points.map((id, i) => ({ ...siteOf(id), label: pinName(kind, i) }))
  }
  state.pick = ({ x, y }) => {
    const w = game.world
    const c = terrainColumn(w, x, y, workshop.follow, workshop.reveal)
    const id =
      kind === 'wheel'
        ? cellId(x, y, visibleMachine(x, y)?.world.level ?? w.level)
        : workshop.follow
          ? c.floor
          : cellId(x, y, w.level)
    if (solid(w, id)) return showToast('请选取开放空间')
    const max = def.steps.length + Number(kind !== 'boiler')
    const i = Math.min(max - 1, points.length)
    if (kind === 'wheel' && buildingAt(w, id)?.type !== (i ? 'pump' : 'hydro_turbine'))
      return showToast(i ? '请选择回水泵' : '请点选水轮发电机')
    if (kind === 'flood' && i === 1 && id === points[0]) return showToast('请选另一个下游测流格')
    points[i] = id
    render()
  }
  render()
}
