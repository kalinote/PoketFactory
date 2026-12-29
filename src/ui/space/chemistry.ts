import { MIX_STEP } from '@/data/atmosphere'
import { game } from '@/app/session'
import { paths, assess, recent, conversion } from '@/simulation/space/chemistry'
import { FACES, adjacent, solid, panelAt } from '@/world/space/geometry'
import { aperture } from '@/world/space/links'
import { fittings, faceNames } from '@/data/structure'
import { SUBSTANCES } from '@/data/substances'
import { num } from './readings'
import { charge } from '@/data/bed'
const name = (k: string) => SUBSTANCES[k]?.name ?? k
const options = paths.filter((p) => !p.spec.reverseOf)
const pct = (n: number | null) => (n === null ? '—' : num(100 * n, 2) + '%')
export function chemistryPanel(id: number) {
  const w = game.world,
    s = w.space
  if (
    id < 0 ||
    solid(w, id) ||
    (!s.chemistry &&
      !s.deposits.has(id) &&
      !recent(game, id)?.length &&
      !FACES.some((d) => panelAt(s, id, d)))
  )
    return ''
  const m = s.chemistry
  const pref =
    options.find((p) => p.charges.some((c) => s.deposits.get(id)?.amounts[c.key])) ??
    options.find((p) => recent(game, id)?.some((r) => r.id === p.rule.id && r.rate))
  return (
    '<details id="zChem" ' +
    (m?.cell === id ? 'open' : '') +
    '><summary>空间反应</summary><label>跟踪反应<select id="zRoute">' +
    options
      .map(
        (p) =>
          '<option value="' +
          p.rule.id +
          '" ' +
          (p === pref ? 'selected' : '') +
          '>' +
          p.rule.name +
          '</option>',
      )
      .join('') +
    '</select></label><div id="zReact"></div><button class="z-link" data-act="locateChem" hidden></button><button class="z-link" data-act="chemMeter">' +
    (m?.cell === id ? '重新计量' : m ? '改测本格' : '开始计量') +
    '</button>' +
    (m?.cell === id ? '<button class="z-link" data-act="chemStop">停止计量</button>' : '') +
    '</details>'
  )
}
export function contactFace(id: number, reason: string) {
  const w = game.world,
    s = w.space
  const kinds =
    reason.includes('预热') || reason.includes('供热') || reason.includes('热量')
      ? ['heat']
      : reason.includes('料床缺') || reason.includes('催化')
        ? ['charge']
        : reason.includes('背压') || reason.includes('排液')
          ? ['outlet', 'spill', 'tap']
          : ['inlet']
  const cells = new Set([id])
  for (const cell of cells) {
    if (cells.size > 128) break
    for (const d of FACES) {
      const p = panelAt(s, cell, d)
      if (p?.cell === cell && kinds.includes(p.fitting))
        return { cell, dir: d, name: faceNames[d] + '面' + fittings[p.fitting].name }
      const next = adjacent(s, cell, d)
      if (aperture(p) > 0 && !solid(w, next)) cells.add(next)
    }
  }
  return undefined
}

export function refreshChem(id: number) {
  const el = document.querySelector<HTMLSelectElement>('#zRoute')
  if (!el || !document.querySelector<HTMLDetailsElement>('#zChem')?.open) return
  const p = options.find((q) => q.rule.id === el.value)!
  const s = game.world.space,
    m = s.chemistry
  const now = assess(game, id, MIX_STEP, paths, true).readings
  const rows = recent(game, id) ?? []
  const match = (key: string) =>
    key === p.rule.id || paths.some((q) => q.spec.reverseOf === p.rule.id && q.rule.id === key)
  const active = rows.find((r) => match(r.id) && r.rate)
  const r = active ?? now.find((q) => q.id === p.rule.id)!
  const reverse = r.id !== p.rule.id
  const text = [
    active ? (reverse ? '逆向' : '正向') + ' · ' + num(r.rate, 3) + ' mol/s' : r.reason || '等待下一步',
    p.rule.equation.replace('===', '→'),
    num(r.temp, 1) + ' °C' + (p.rule.surface ? ' · 暴露 ' + num(r.area, 4) + ' m²' : ''),
  ]
  if (active && r.reason) text.push(r.reason)
  if (p.spec.catalyst) {
    const c = charge(p.spec.catalyst.item)!
    text.push(
      s.deposits.get(id)?.amounts[c.key] && !s.liquids.has(id)
        ? '催化面已接触'
        : '基础速率 · 可露出' + name(c.species) + '催化面',
    )
  }
  if (m?.cell === id) {
    const result = conversion(m, p)
    text.push(
      '本格 · ' + num(s.elapsed - m.started, 1) + ' s · 净进度 ' + num(result.extent, 3) + ' mol',
      name(p.first) + '转化率 ' + pct(result.conversion) + ' · 净耗 ' + num(result.used, 2) + ' mol',
      '期初与补入 ' +
        num(result.supply, 2) +
        ' · 剩余 ' +
        num(result.left, 2) +
        ' · 流出 ' +
        num(result.lost, 2) +
        ' mol',
    )
    for (const key of Object.keys(p.products)) {
      const v = conversion(m, p, p.first, key)
      text.push(
        name(key) +
          '净生成 ' +
          num(v.made, 2) +
          ' mol · 收率 ' +
          pct(v.yield) +
          ' · 余量 ' +
          num(m.stock[key] ?? 0, 2) +
          ' · 流出 ' +
          num(m.lost[key] ?? 0, 2) +
          ' mol',
      )
    }
    text.push((result.heat < 0 ? '吸热 ' : '放热 ') + num(Math.abs(result.heat), 1))
  }
  document.getElementById('zReact')!.textContent = text.join('\n')
  const button = document.querySelector<HTMLButtonElement>('[data-act="locateChem"]')!
  const hit = r.reason && contactFace(id, r.reason)
  button.hidden = !hit
  if (hit) {
    button.dataset.reason = r.reason
    button.textContent = '查看' + hit.name + ' ›'
  }
}
