import { processFault } from '@/world/space/survey'
import { game } from '@/app/session'
import { PROCESS_GOALS, type ProcessGoal } from '@/core/types/engineering'
import { faceNames, fittings, formatLevel } from '@/data/structure'
import { SUBSTANCES } from '@/data/species'
import { BUILDING_NAMES } from '@/data/buildings'
import { mesh } from '@/data/interfaces'
import { beginTrial, sample, trialStatus, trials } from '@/progression/trials'
import { paths } from '@/simulation/space/chemistry'
import { occupiedLevels } from '@/world/space/levels'
import { adjacent, siteOf, cellId } from '@/world/space/geometry'
import { beginSelection, endSelection, header, locate, actionButton } from './selection'
import { element } from './dom'
import { showToast } from './hud'

const help = {
  filter: '在上游一侧安装滤网，从相邻的下游格收集清液。等流量下降后反冲洗，再恢复供液。',
  first: '在集液格打开「馏出与回流」，选产品口并开始计量。这里选一格原料混合液作为参照。',
  purify: '使用馏出计量。先记录直排样本，再接回流，重新计量并绑定第二批。两批保持进料组成和采出量一致。',
  convert: '在出料格打开「空间反应」并开始计量。记录首批后改气路，重新计量。两批供应相同数量的关键原料。',
  guard: '给执行端设置保护锁定。选本格生成并排出的组分。稳定 3 秒后触发保护，排障复位，再连续生产 30 秒。',
}
function address(id: number) {
  const { x, y, z } = siteOf(id)
  return formatLevel(z) + ' (' + (x + 1) + ',' + (y + 1) + ')'
}
export function trialList() {
  const s = game.world.space,
    el = element('processGoals')
  el.replaceChildren()
  for (const k of PROCESS_GOALS) {
    const item = s.projects?.find((q) => q.kind === k)
    el.append(
      actionButton(trials[k] + '　' + (item ? trialStatus(s, item) : '选择测点 ›'), () => selectProject(k)),
    )
  }
}
export function selectProject(kind: ProcessGoal) {
  const s = game.world.space,
    m = s.process
  const old = s.projects?.find((p) => p.kind === kind)
  element('recipesModal').classList.remove('show')
  const { state, dock } = beginSelection(() => {})
  const box = document.createElement('div')
  box.className = 'wire-editor logic-form'
  const note = document.createElement('small')
  note.textContent = help[kind]
  const live = document.createElement('small')
  live.className = 'logic-status'
  box.append(note, live)
  const panels = [...s.panels]
  const devices: [number, number, string][] = []
  if (kind === 'guard') {
    for (const [, p] of panels)
      if (p.control?.trip && p.sensorTag) devices.push([p.sensorTag, p.cell, fittings[p.fitting].name])
    for (const w of occupiedLevels(game.world))
      for (const [y, row] of w.grid.entries())
        for (const [x, b] of row.entries())
          if (b && 'control' in b && b.control?.trip && b.sensorTag)
            devices.push([b.sensorTag, cellId(x, y, w.level), BUILDING_NAMES[b.type]])
  }
  const dist = kind === 'first' || kind === 'purify'
  function field(name: string) {
    const l = document.createElement('label'),
      el = document.createElement('select')
    l.textContent = name
    l.append(el)
    box.append(l)
    return el
  }
  const secondary = field(kind === 'filter' ? '上游滤网' : '受控端 · 保护测点随接线')
  secondary.parentElement!.hidden = kind !== 'filter' && kind !== 'guard'
  if (kind === 'filter')
    for (const [key, p] of panels)
      if (mesh(p)?.screen) secondary.add(new Option(address(p.cell) + faceNames[p.dir] + '面', String(key)))
  if (kind === 'guard')
    for (const [tag, id, name] of devices) secondary.add(new Option(address(id) + name, String(tag)))
  const outlet = field('产品口')
  const feed = field('原料格')
  feed.parentElement!.hidden = !dist
  for (const id of m?.cells ?? [])
    if (s.liquids.has(id) && id !== m?.splitter) feed.add(new Option(address(id), String(id)))
  const route = field('反应')
  route.parentElement!.hidden = kind !== 'convert'
  for (const p of paths) if (!p.spec.reverseOf) route.add(new Option(p.rule.name, p.rule.id))
  const target = field(kind === 'convert' ? '关键原料' : '目标组分')
  target.parentElement!.hidden = kind === 'filter'
  function substances() {
    const path = paths.find((p) => p.rule.id === route.value)
    target.replaceChildren()
    for (const [id, a] of Object.entries(SUBSTANCES))
      if (kind !== 'convert' || (path?.nu[id] ?? 0) < 0) target.add(new Option(a.name, id))
    if (old) target.value = old.target
    if (!target.value) target.selectedIndex = 0
  }
  function filterPorts() {
    const sieve = s.panels.get(+secondary.value)
    outlet.replaceChildren()
    for (const [key, p] of panels)
      if (
        ['outlet', 'spill', 'tap', 'valve'].includes(p.fitting) &&
        (!dist || key === m?.product) &&
        (kind !== 'filter' || (sieve && p.cell === adjacent(s, sieve.cell, sieve.dir))) &&
        (kind !== 'convert' || s.chemistry?.cell === p.cell)
      )
        outlet.add(
          new Option(address(p.cell) + ' ' + faceNames[p.dir] + fittings[p.fitting].name, String(key)),
        )
    if (old) outlet.value = String(old.outlet)
    if (!outlet.value) outlet.selectedIndex = 0
  }
  let following = false
  function update() {
    const p = s.panels.get(+outlet.value)
    const pins = []
    if (p && outlet.value) pins.push({ ...siteOf(p.cell), label: faceNames[p.dir] + '面 · 产品' })
    const src =
      dist && feed.value
        ? +feed.value
        : kind === 'filter'
          ? s.panels.get(+secondary.value)?.cell
          : devices.find((a) => a[0] === +secondary.value)?.[1]
    if (src !== undefined)
      pins.push({
        ...siteOf(src),
        label: kind === 'guard' ? '受控端' : kind === 'filter' ? '上游滤网' : '原料',
      })
    const fault = dist ? processFault(game.world) : undefined
    state.marks =
      following && fault
        ? [{ ...siteOf(fault.id), label: faceNames[fault.dir] + '面 · ' + fault.reason, bad: true }]
        : pins
    if (fault && !old?.done && !old?.recorded)
      live.textContent = address(fault.id) + ' ' + faceNames[fault.dir] + '面 · ' + fault.reason
    else if (old) {
      live.textContent =
        trialStatus(s, old) +
        (old.first
          ? '\n首批 ' + old.first.amount.toFixed(3) + ' mol · ' + (old.first.score * 100).toFixed(2) + '%'
          : '')
    } else
      live.textContent = outlet.value
        ? '仅记录绑定后的实物流。创造投料会使本批失效。'
        : '尚无匹配出口 · 请按提示搭建并开启计量'
  }
  route.onchange = substances
  secondary.onchange = () => {
    filterPorts()
    update()
  }
  outlet.onchange = feed.onchange = update
  filterPorts()
  substances()
  if (old) {
    if (old.rule) route.value = old.rule
    if (old.second !== undefined && !dist) secondary.value = String(old.second)
    if (dist) feed.value = String(old.source)
    filterPorts()
    substances()
  }
  function focus() {
    following = true
    update()
    const a = kind === 'filter' ? state.marks[1] : state.marks[0]
    if (a) locate(a)
  }
  box.append(actionButton('定位测点', focus))
  if (old) {
    if (!old.first && (kind === 'purify' || kind === 'convert'))
      box.append(
        actionButton('记录首批', () => {
          const value = sample(s, old)
          if (!value || old.invalid) return showToast('等待有效样本')
          old.first = structuredClone(value)
          old.recorded = true
          finish()
        }),
      )
    box.append(
      actionButton('停止并清空记录', () => {
        s.projects = s.projects?.filter((q) => q !== old)
        finish()
      }),
    )
  }
  function finish() {
    game.emit({ type: 'save' })
    endSelection()
    trialList()
  }
  const confirm = actionButton(
    old?.recorded ? '绑定第二批' : old ? '重建基线' : '开始追踪',
    () => {
      try {
        if (!outlet.value) throw Error('请先选择有效出口')
        const o = s.panels.get(+outlet.value)!
        const second = secondary.value ? +secondary.value : undefined
        const source =
          dist && feed.value ? +feed.value : kind === 'filter' ? s.panels.get(second!)?.cell : o.cell
        if (source === undefined || (dist && !feed.value)) throw Error('重新选取原料位置')
        if (old?.first && (old.target !== target.value || (kind === 'convert' && old.rule !== route.value)))
          throw Error('目标不同，请先清空首批记录')
        if (old?.first && old.start === (dist ? s.process : s.chemistry)?.started)
          throw Error('请重新开启计量，再绑定第二批')
        beginTrial(
          game,
          kind,
          +outlet.value,
          source,
          kind === 'filter' ? 'filter' : target.value,
          second,
          kind === 'convert' ? route.value : undefined,
          old?.first,
        )
        finish()
        showToast('已开始 · 在指南「目标」查看进度')
      } catch (e) {
        showToast((e as Error).message)
      }
    },
    'wire-confirm',
  )
  dock.replaceChildren(header(trials[kind]), box, confirm)
  state.update = update
  update()
}
