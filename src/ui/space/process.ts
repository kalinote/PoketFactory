import { game } from '@/app/session'
import type { Amounts } from '@/core/types/material'
import { faceNames, fittings } from '@/data/structure'
import { SUBSTANCES } from '@/data/species'
import { readAir } from '@/simulation/environment/air'
import { addMoles } from '@/simulation/fluid/balance'
import { branches, inventory, results, startProcess, sum } from '@/simulation/space/process'
import { siteOf } from '@/world/space/geometry'
import { trace } from '@/simulation/space/process'
import { adjacent, cellVolume, DOWN, FACES, heightOf, liquidAt, panelAt, solid } from '@/world/space/geometry'
import { landing } from '@/world/space/drop'
import { num } from './readings'

function composition(m: Amounts) {
  const total = sum(m)
  if (total <= 0) return '—'
  return Object.keys(m)
    .filter((k) => m[k]! > 0)
    .sort((a, b) => m[b]! - m[a]!)
    .map((k) => (SUBSTANCES[k]?.name ?? '其他') + ' ' + num((m[k]! / total) * 100, 1) + '%')
    .join(' · ')
}
export function stageReading(id: number) {
  const w = game.world,
    s = w.space
  if (id < 0 || solid(w, id) || !FACES.some((d) => panelAt(s, id, d))) return ''
  const l = s.liquids.get(id)?.layers.at(-1),
    air = readAir(game, id)
  const other = adjacent(s, id, DOWN)
  const dp =
    other >= 0 && !solid(w, other)
      ? ' · 下层压差 ' + num(readAir(game, other).pressure - air.pressure, 4) + ' bar'
      : ''
  const phase = s.phaseRates.get(id) ?? 0
  return (
    num(l?.temp ?? air.temp) +
    ' °C · ' +
    num(air.pressure, 3) +
    ' bar' +
    dp +
    ' · 液深 ' +
    num(liquidAt(s, id) / cellVolume(w, id), 4) +
    ' 层 · ' +
    (phase < 0 ? '净冷凝 ' : '净汽化 ') +
    num(Math.abs(phase), 4) +
    ' L/s' +
    (l ? '\n表液 ' + composition(addMoles({}, l.fluids)) : '') +
    '\n气相 ' +
    composition(addMoles({}, air.fractions))
  )
}
export function meterPanel(id: number) {
  const s = game.world.space,
    m = s.process
  const list = branches(s, id)
  const here = m?.splitter === id
  if (!list.length && !m?.cells.includes(id)) return ''
  const feed = list.some((a) => ['tap', 'outlet'].includes(a.p.fitting))
    ? '<label id="zInletLabel" hidden>回流管接回的进料口<select id="zReturnInlet"></select></label>'
    : ''
  const items = (key?: number) =>
    list
      .map(
        (a) =>
          '<option value="' +
          a.key +
          '" ' +
          (a.key === key ? 'selected' : '') +
          '>' +
          faceNames[a.dir] +
          ' · ' +
          fittings[a.p.fitting].name +
          '</option>',
      )
      .join('')
  return (
    '<details id="zProcess" ' +
    (here ? 'open' : '') +
    '><summary>馏出与回流</summary><div id="zYield"></div>' +
    (list.length
      ? '<div class="z-fields"><label>产品出口<select id="zProduct">' +
        items(here ? m.product : list[0]?.key) +
        '</select></label><label>回流口<select id="zReturn"><option value="">无</option>' +
        items(here ? m.reflux : list[1]?.key) +
        '</select></label></div>' +
        feed +
        '<label>目标采出量 · mol（选填）<input id="zGoalMol" inputmode="decimal" type="number" step="any" min="0" value="' +
        (here ? (m.goal ?? '') : '') +
        '"></label><button class="z-link" data-act="meter">' +
        (m ? '重新计量' : '开始计量') +
        '</button>'
      : '') +
    (m ? '<button class="z-link" data-act="stopMeter">停止并清空</button>' : '') +
    '<p class="z-note">从集液格选两条支路。只计量连通仓内的物质，阀和孔板两侧都算仓内。接收罐请单独围合。改建后重新计量。</p></details>'
  )
}
export function updateInlets(id: number) {
  const label = document.getElementById('zInletLabel')
  const target = document.querySelector<HTMLSelectElement>('#zReturnInlet')
  if (!target || !label) return
  const product = Number(document.querySelector<HTMLSelectElement>('#zProduct')!.value)
  const value = document.querySelector<HTMLSelectElement>('#zReturn')!.value
  const s = game.world.space,
    ret = Number(value)
  label.hidden = !value || !['tap', 'outlet'].includes(s.panels.get(ret)?.fitting ?? '')
  if (label.hidden) return
  const cells = trace(game, id, product, ret)
  target.replaceChildren(new Option('选择接回点', ''))
  if (!cells) return
  for (const [k, p] of s.panels) {
    if (k === product || k === ret || !cells.includes(p.cell) || !['tap', 'inlet'].includes(p.fitting))
      continue
    const { x, y, z } = siteOf(p.cell)
    target.add(
      new Option(
        'Z' + z + ' · ' + x + ',' + y + ' ' + faceNames[p.dir],
        String(k),
        false,
        k === s.process?.returnInlet,
      ),
    )
  }
}
export function setMeter(id: number, stop: boolean) {
  const s = game.world.space
  if (stop) s.process = undefined
  else {
    const product = Number(document.querySelector<HTMLSelectElement>('#zProduct')!.value)
    const ret = document.querySelector<HTMLSelectElement>('#zReturn')!.value
    if (String(product) === ret) return '请选择不同的出口'
    const inlet = document.querySelector<HTMLSelectElement>('#zReturnInlet')?.value
    const goal = document.querySelector<HTMLInputElement>('#zGoalMol')!
    if (!goal.validity.valid || (goal.value && !(goal.valueAsNumber > 0))) return '请填写正数或留空'
    if (
      !startProcess(
        game,
        id,
        product,
        ret ? Number(ret) : undefined,
        goal.value ? goal.valueAsNumber : undefined,
        inlet ? Number(inlet) : undefined,
      )
    )
      return '检查围合、回流落点和独立接收罐 · 最多 128 格'
  }
  game.emit({ type: 'save' })
  return undefined
}
function report() {
  const w = game.world,
    s = w.space,
    m = s.process
  if (!m) return ''
  const product = s.panels.get(m.product),
    back = m.reflux === undefined ? undefined : s.panels.get(m.reflux)
  const bottom = m.cells.reduce((a, b) =>
    heightOf(a) < heightOf(b) || (heightOf(a) === heightOf(b) && liquidAt(s, a) > liquidAt(s, b)) ? a : b,
  )
  const dp = readAir(game, bottom).pressure - readAir(game, m.splitter).pressure
  const rows: string[] = []
  for (const [name, p] of [
    ['产品', product],
    ['回液', back],
  ] as const) {
    if (!p) continue
    if (!p.opening) {
      if (p === product) rows.push('产品口已关闭')
    } else if (p.fitting === 'spill' && landing(w, p) < 0) rows.push(name + '通路受阻 · 检查下方净空')
    else if (!p.rate && p.message && p.message !== '未到堰高') rows.push(name + ' · ' + p.message)
    if (rows.length) break
  }
  const out = sum(m.collected),
    ret = sum(m.returned)
  const ratio = out > 0 ? num(ret / out, 2) : '—'
  const delivering = (p: typeof product) =>
    p?.opening && p.medium === 'liquid' && (p.rate ?? 0) * (p.cell === m.splitter ? 1 : -1) > 0
  const flow = delivering(product)
    ? delivering(back)
      ? '采出与回流'
      : '采出中'
    : delivering(back)
      ? '全回流'
      : '无流动'
  const lines = [flow + ' · 累计采出 ' + num(out, 3) + ' mol' + (out > 0 ? ' · 回流比 ' + ratio : '')]
  for (const k of Object.keys(m.collected)) {
    const v = results(m, k)
    if (v.purity === null) continue
    lines.push(
      (SUBSTANCES[k]?.name ?? '其他') +
        ' ' +
        num(v.purity * 100, 2) +
        '% · 窗口回收 ' +
        (v.recovery === null ? '—' : num(v.recovery * 100, 2) + '%'),
    )
  }
  if (!out) lines.push('未采出')
  if (m.goal)
    lines.push(
      '目标 ' +
        num(m.goal, 3) +
        ' mol · ' +
        (m.reached === undefined ? '尚未达到' : num(m.reached, 2) + ' s 达到'),
    )
  const extra = [
    '计时 ' +
      num(s.elapsed - m.started) +
      ' s · 首滴 ' +
      (m.first === undefined ? '—' : num(m.first, 2) + ' s'),
    '回流支路 ' +
      num(ret, 3) +
      ' mol' +
      (m.inTransit ? ' · 管存变化 ' + num(sum(m.inTransit), 3) + ' mol' : '') +
      ' · 总压降 ' +
      num(dp, 4) +
      ' bar',
    '供热 ' + num(m.heating, 0) + ' · 冷却 ' + num(m.cooling, 0) + ' 热量',
    '单位供热 ' + (out > 0 ? num(m.heating / out, 1) + ' /mol' : '—'),
    '持液 ' + num(m.initialL, 2) + ' → ' + num(inventory(s, m.cells), 2) + ' L · ' + m.cells.length + ' 格',
    '进料 ' +
      num(sum(m.feed), 3) +
      ' mol · 釜底 ' +
      num(sum(m.bottoms), 3) +
      ' mol · 尾气 ' +
      num(sum(m.exhaust), 3) +
      ' mol',
  ]
  return [...rows, ...lines, ...extra].join('\n')
}
export function updateProcess(id: number) {
  const stage = document.getElementById('zStage')
  if (stage) {
    stage.textContent = stageReading(id)
    stage.hidden = !stage.textContent
  }
  const target = document.getElementById('zYield')
  if (target && target.closest('details')?.open) target.textContent = report()
}
