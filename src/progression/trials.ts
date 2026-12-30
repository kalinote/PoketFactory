import type { GameState } from '@/core/types/game'
import type { Panel, Space } from '@/core/types/space'
import type { Amounts } from '@/core/types/material'
import type { ProcessGoal, Sample, Trial } from '@/core/types/engineering'
import { adjacent, siteOf, validCell } from '@/world/space/geometry'
import { bindProbe } from '@/simulation/fluid/probes'
import { outputs } from '@/simulation/fluid/logic'
import { addMoles } from '@/simulation/fluid/balance'
import { sum } from '@/simulation/space/process'
import { paths } from '@/simulation/space/chemistry'
import { mesh } from '@/data/interfaces'
export const trials = {
  filter: '滤清与复流',
  first: '第一批馏出物',
  purify: '回流提纯',
  convert: '提高转化',
  guard: '自动守护',
}
const eps = 1e-7
const distill = (p: Trial) => p.kind === 'first' || p.kind === 'purify'
function charge(s: Space, cell: number) {
  const a: Amounts = {}
  for (const l of s.liquids.get(cell)?.layers ?? []) addMoles(a, l.fluids)
  return a
}
function tag(g: GameState, p: Panel) {
  return bindProbe(g, { ...siteOf(p.cell), kind: 'panel', face: p.dir }).tag!
}
export function beginTrial(
  g: GameState,
  kind: ProcessGoal,
  outlet: number,
  source: number,
  target: string,
  second?: number,
  rule?: string,
  first?: Sample,
) {
  const s = g.world.space,
    o = s.panels.get(outlet)
  if (!o || !['outlet', 'valve', 'tap', 'spill'].includes(o.fitting)) throw Error('先选接收端之前的出料口')
  const p: Trial = {
    kind,
    outlet,
    source,
    target,
    second,
    rule,
    first,
    tags: [],
    start: s.elapsed,
    feed: {},
    stock: 0,
    out: 0,
    product: 0,
    reflux: 0,
    created: 0,
    consumed: 0,
    cooling: 0,
    seconds: 0,
    stage: 0,
    peak: 0,
    low: 0,
    retained: 0,
    previous: 0,
    gap: 0,
    done: false,
  }
  let extra: Panel | undefined
  if (kind === 'filter') {
    extra = s.panels.get(second!)
    if (!extra || !mesh(extra)?.screen || source !== extra.cell || o.cell !== adjacent(s, source, extra.dir))
      throw Error('从上游选滤网，再选下游相邻格的清液出口')
    p.retained = extra.clog ?? 0
  } else if (distill(p)) {
    const m = s.process
    if (!m || m.product !== outlet || !m.cells.includes(source) || source === m.splitter)
      throw Error('请先从集液格开启馏出计量，再选独立的原料格')
    p.start = m.started
    p.second = m.reflux
    extra = m.reflux === undefined ? undefined : s.panels.get(m.reflux)
    p.feed = charge(s, source)
    if (!(p.feed[target]! > eps && sum(p.feed) > p.feed[target]! + eps))
      throw Error('原料格需要含目标组分的混合液')
    if (kind === 'purify' && first && !extra) throw Error('第二批先绑定回流口')
    const initial = charge(s, m.splitter)
    p.stock = sum(initial)
    p.consumed = initial[target] ?? 0
    p.cooling = m.cooling
  } else if (kind === 'convert') {
    const m = s.chemistry,
      path = paths.find((q) => q.rule.id === rule)
    if (!m || source !== m.cell || !path || !(path.nu[target]! < 0) || o.cell !== m.cell)
      throw Error('先在出料口所在反应格开启空间反应计量')
    p.start = m.started
    p.feed = { [target]: m.stock[target] ?? 0 }
    p.stock = m.feed[target] ?? 0
    p.consumed = m.net[path.rule.id] ?? 0
  } else {
    const a = outputs(g).find((b) => b.sensorTag === second)
    if (!a?.control?.trip || !second || o.cell !== source) throw Error('需选择带保护锁定的受控端和产物仓出口')
  }
  if (!validCell(s, source)) throw Error('无效边界')
  p.tags = [tag(g, o)]
  if (extra) p.tags.push(tag(g, extra))
  s.projects = [p, ...(s.projects ?? []).filter((q) => q.kind !== kind)]
  return p
}
// Signed accepted boundary transfers only. An output must have a local
// production witness as well. Neither old inventory nor recirculation
// creates condensation or a positive net reaction extent.
export function recordTrial(s: Space, key: number, stock: Amounts, amount: number, gas: boolean) {
  for (const p of s.projects ?? []) {
    if (p.done || p.invalid || p.recorded) continue
    if (distill(p)) {
      if (gas) continue
      if (key === p.second && !s.process?.inTransit) {
        const panel = s.panels.get(key)!
        const net = panel.cell === s.process?.splitter ? amount : -amount
        p.reflux += sum(addMoles({}, stock, net))
        continue
      }
    }
    if (key !== p.outlet) continue
    if (p.kind === 'filter' && gas) continue
    const signed = distill(p) && s.panels.get(key)?.cell !== s.process?.splitter ? -amount : amount
    const mol = addMoles({}, stock, signed)
    p.out += sum(mol)
    if (p.kind === 'convert') {
      const path = paths.find((x) => x.rule.id === p.rule)
      if (path) for (const [k, n] of Object.entries(mol)) if ((path.nu[k] ?? 0) > 0) p.product += n
    } else p.product += mol[p.target] ?? 0
  }
}
export function produced(s: Space, cell: number, species: string, n: number, rule?: string) {
  for (const p of s.projects ?? []) {
    if (p.done || p.invalid || p.recorded) continue
    if (distill(p) && !rule && cell === s.process?.splitter && p.target === species) p.created += n
    if (p.kind === 'guard' && cell === p.source && p.target === species) p.created += n
    if (p.kind === 'convert' && cell === p.source && p.rule === rule && species === p.target) p.created -= n
  }
}
export function sample(s: Space, p: Trial): Sample | undefined {
  if (distill(p)) {
    const m = s.process
    if (
      !m ||
      m.started !== p.start ||
      m.product !== p.outlet ||
      m.reflux !== p.second ||
      p.out <= p.stock + eps ||
      p.created <= eps ||
      p.product <= p.consumed + eps ||
      m.cooling <= p.cooling + eps
    )
      return
    const amount = p.out - p.stock
    const net = p.product - p.consumed
    if (net > amount + eps) return
    return { amount, supply: p.feed, score: net / amount }
  }
  if (p.kind === 'convert') {
    const m = s.chemistry
    if (
      !m ||
      m.started !== p.start ||
      m.cell !== p.source ||
      p.product <= eps ||
      p.out <= eps ||
      p.created <= eps
    )
      return
    const x = paths.find((q) => q.rule.id === p.rule)
    const used = x ? -(x.nu[p.target] ?? 0) * ((m.net[p.rule!] ?? 0) - p.consumed) : 0
    const available = (p.feed[p.target] ?? 0) + (m.feed[p.target] ?? 0) - p.stock
    if (available > eps && used > eps && used <= available + eps)
      return { amount: available, supply: { [p.target]: available }, score: used / available }
  }
  return undefined
}

function close(a: number, b: number) {
  return Math.abs(a - b) <= Math.max(eps, 0.001 * Math.max(a, b))
}
export function compare(p: Trial, b: Sample) {
  const a = p.first!
  if (!close(a.amount, b.amount))
    return b.amount < a.amount
      ? '还需 ' + (a.amount - b.amount).toFixed(3) + ' mol'
      : '样本量超过首批，请重测'
  const x = sum(a.supply),
    y = sum(b.supply)
  if (
    [...new Set([...Object.keys(a.supply), ...Object.keys(b.supply)])].some(
      (k) => !close((a.supply[k] ?? 0) / x, (b.supply[k] ?? 0) / y),
    )
  )
    return '两批进料组成不同'
  if (p.kind === 'purify' && p.reflux <= eps) return '尚无实际回流'
  return b.score > a.score + 1e-5 ? '' : '未提高 · 检查旁路和接触面'
}
export function trialStatus(s: Space, p: Trial) {
  if (p.recorded) return '已保存首批 · 改造后再绑定第二批'
  if (p.invalid) return '边界已变或有创造投料，请重新绑定'
  if (p.done) return '已达成'
  if (p.kind === 'filter')
    return ['等待截留 · 溶解物可穿过滤网', '等待积料导致流量下降', '反冲洗后恢复正向清液流'][p.stage]!
  if (p.kind === 'guard')
    return (
      ['等待稳定净生产', '等待真实扰动触发保护', '排障、确认复位并恢复生产'][p.stage]! +
      ' · ' +
      p.seconds.toFixed(1) +
      ' s'
    )
  const r = sample(s, p)
  if (!r)
    return p.kind === 'convert'
      ? '检查供热、原料接触与净出料'
      : !s.process || s.process.cooling <= p.cooling + eps
        ? '冷端没有带走热量'
        : '等待新冷凝与净采出 · 已出 ' + p.out.toFixed(3) + ' mol'
  const value = (r.score * 100).toFixed(2) + '% · ' + r.amount.toFixed(3) + ' mol'
  return value + ' · ' + (p.kind === 'first' ? '检查富集程度' : p.first ? compare(p, r) : '可记录首批')
}
export function observeTrials(g: GameState, dt: number) {
  const s = g.world.space
  for (const p of s.projects ?? []) {
    if (p.done || p.invalid || p.recorded) continue
    const o = s.panels.get(p.outlet)
    if (
      !o ||
      o.sensorTag !== p.tags[0] ||
      (p.tags.length > 1 && s.panels.get(p.second!)?.sensorTag !== p.tags[1])
    ) {
      p.invalid = true
      continue
    }
    if (p.kind === 'filter') {
      const filter = s.panels.get(p.second!)!,
        load = filter.clog ?? 0
      const flow = Math.max(0, filter.rate ?? 0)
      if (p.stage < 2) p.peak = Math.max(p.peak, flow)
      if (!p.stage && load > p.retained + eps) p.stage = 1
      if (p.stage === 1 && p.peak > eps && flow < p.peak * 0.9 && load > p.retained + eps) {
        p.stage = 2
        p.low = flow
        p.retained = load
      }
      if (
        p.stage === 2 &&
        load + eps < p.retained &&
        flow > p.low + eps &&
        p.out > p.previous + eps &&
        p.out > eps
      )
        p.done = true
      p.previous = p.out
    } else if (p.kind === 'guard') {
      const b = outputs(g).find((b) => b.sensorTag === p.second),
        c = b?.control
      if (!c?.trip) {
        p.invalid = true
        continue
      }
      const active = c.running && !c.manual && !c.locked
      const net = Math.min(p.product, p.created)
      if (p.stage === 1 && c.locked && !c.running) {
        p.stage = 2
        p.seconds = 0
        p.previous = net
      }
      if (!active) {
        p.product = 0
        p.created = 0
        p.previous = 0
      }
      if (active && net > p.previous + eps && net > 0) {
        p.previous = net
        p.gap = 0
        p.seconds += dt
      } else if (!active || (p.gap += dt) > 0.25) {
        p.seconds = 0
      } else if (p.seconds > 0) p.seconds += dt
      if (!p.stage && p.seconds >= 3 - eps) p.stage = 1
      if (p.stage === 2 && p.seconds >= 30 - eps && active && p.gap === 0) p.done = true
    } else {
      if (
        distill(p)
          ? s.process?.started !== p.start || s.process.product !== p.outlet || s.process.reflux !== p.second
          : s.chemistry?.started !== p.start || s.chemistry.cell !== p.source
      ) {
        p.invalid = true
        continue
      }
      const r = sample(s, p)
      if (r)
        p.done =
          p.kind === 'first' ? r.score > p.feed[p.target]! / sum(p.feed) + 1e-5 : !!p.first && !compare(p, r)
    }
  }
}
