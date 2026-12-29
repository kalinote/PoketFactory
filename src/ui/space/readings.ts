import { dryCharge } from '@/data/bed'
import { game } from '@/app/session'
import type { Amounts } from '@/core/types/material'
import type { Panel } from '@/core/types/space'
import { FLUIDS, SOLUTIONS } from '@/data/fluids'
import { fusionRules, liquidRules, solidName, solidColor } from '@/data/phase'
import { SUBSTANCES } from '@/data/species'
import { layerColor } from '@/rendering/matter'
import { liquidActivity, spatialBalance } from '@/simulation/fluid/balance'
import { salts } from '@/simulation/fluid/solids'
import { saturationBar } from '@/simulation/thermal/phase'
import { cellVolume, depositAt } from '@/world/space/geometry'

export const num = (n: number, d = 1) =>
  Number(n.toFixed(d)).toLocaleString('zh-CN', { maximumFractionDigits: d })
const amount = (n: number) => (n && Math.abs(n) < 0.001 ? n.toExponential(2) : num(n, 3))
const chip = (color: string) => '<i class="z-chip" style="background:' + color + '"></i>'
const unit = (k: string) => (FLUIDS[k]?.kind === 'gas' ? ' SL' : ' L')
const name = (k: string) => FLUIDS[k]?.shortName ?? FLUIDS[k]?.name ?? k

export function bubblePoint(fluids: Amounts, p: number) {
  const terms = Object.entries(liquidActivity(fluids)).flatMap(([k, x]) => {
    const r = liquidRules.get(k)
    return r && p >= (FLUIDS[k]!.triplePBar ?? 0) ? [{ r, x }] : []
  })
  if (!terms.length || p <= 0) return '—'
  const bubble = (t: number) => terms.reduce((v, { r, x }) => v + x * saturationBar(r, t), 0)
  let lo = -273,
    hi = Math.min(10000, ...terms.map(({ r }) => FLUIDS[r.liquid]!.critTempC ?? 10000))
  if (bubble(hi) < p) return '—'
  for (let i = 0; i < 26; i++) {
    const mid = (lo + hi) / 2
    if (bubble(mid) > p) hi = mid
    else lo = mid
  }
  return num(hi)
}

function portions(key: string, n: number) {
  const salt = salts.get(key)
  if (salt) return ' · 含盐 ' + amount(salt.kg * n) + ' kg'
  const a = SOLUTIONS[key]?.absorption
  if (a) return ' · 溶有 ' + name(a.gas) + ' ' + amount(n * a.slPerL) + ' SL'
  return ''
}

export function layerReadings(id: number) {
  const w = game.world,
    s = w.space
  const cap = cellVolume(w, id)
  let base = depositAt(s, id)
  const html: string[] = []
  const bed = s.deposits.get(id)
  if (bed) {
    const rows = Object.entries(bed.amounts).map(([key, n]) => {
      const salt = salts.get(key)
      const c = dryCharge(key)
      const v = n * (salt ?? c ?? fusionRules.get(key)!).solidRatio
      return (
        chip(solidColor(key)) +
        solidName(key) +
        ' ' +
        amount(v) +
        ' L' +
        (salt
          ? ' · ' + amount(salt.kg * n) + ' kg'
          : c
            ? ' · ' + amount(n / c.units) + ' 件 · ' + amount((n * c.kg) / c.units) + ' kg'
            : '')
      )
    })
    html.push(
      '<div class="z-stratum z-bed"><b>格底固体 · ' +
        num((100 * base) / cap, 2) +
        '% · ' +
        num(bed.temp) +
        ' °C</b><br>' +
        rows.join('<br>') +
        '</div>',
    )
  }
  const layers = s.liquids.get(id)?.layers ?? []
  for (const [i, l] of layers.entries()) {
    const low = base / cap
    base += l.liters
    const title = layers.length === 1 ? '液层' : i === layers.length - 1 ? '上层' : i ? '中层' : '底层'
    const rows = Object.entries(l.fluids)
      .sort((a, b) => b[1] - a[1])
      .map(
        ([key, n]) =>
          chip(FLUIDS[key]!.color) +
          name(key) +
          ' ' +
          amount(n) +
          ' L · ' +
          amount((100 * n) / l.liters) +
          '%' +
          portions(key, n),
      )
    html.push(
      '<div class="z-stratum" style="--tint:' +
        layerColor(l) +
        '"><b>' +
        title +
        ' ' +
        num(100 * low, 2) +
        '–' +
        num((100 * base) / cap, 2) +
        '% · ' +
        num(l.temp) +
        ' °C</b><br>' +
        rows.join('<br>') +
        '<small>密度 ' +
        num(l.density, 4) +
        ' kg/L　黏度 ' +
        num(l.viscosity, 3) +
        ' mPa·s</small></div>',
    )
  }
  return html.reverse().join('')
}

export function portRates(p: Panel, id = p.cell) {
  return Object.entries(p.rates ?? {})
    .filter(([, n]) => Math.abs(n) > 1e-7)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .map(([key, n]) => ' · ' + name(key) + ' ' + amount(id === p.cell ? n : -n) + unit(key) + '/s')
    .join('')
}

function materialList(map: Amounts, solid = false) {
  return Object.entries(map)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => {
      const ratio = (fusionRules.get(k) ?? salts.get(k))?.solidRatio ?? 1
      return (solid ? solidName(k) : name(k)) + ' ' + amount(n * (solid ? ratio : 1)) + unit(k)
    })
    .join(' · ')
}
export function accounting(id: number) {
  const s = game.world.space
  const m = s.materials
  const rows = [
    ['进料', materialList(m.in)],
    ['固体投料', materialList(m.solidIn, true)],
    ['出料', materialList(m.out)],
    ['汽化', materialList(m.vaporized)],
    ['冷凝', materialList(m.condensed)],
    ['凝固', materialList(m.frozen)],
    ['熔化', materialList(m.melted)],
    ['析晶', materialList(m.precipitated, true)],
    ['复溶', materialList(m.dissolved, true)],
    ['吸收', materialList(m.absorbed)],
    ['逸出', materialList(m.released)],
    ['大气输入', materialList(game.world.atmosphere.imported)],
    ['大气排出', materialList(game.world.atmosphere.exported)],
  ]
  const l = s.ledger
  let detail = ''
  if (id >= 0) {
    const { moles, heat } = spatialBalance(game, [id])
    const lines = Object.entries(moles).map(
      ([key, n]) => (SUBSTANCES[key]?.name ?? solidName(key)) + ' ' + amount(n) + ' mol',
    )
    detail = '<b>本格 · 所有相态</b><br>' + lines.join(' · ') + '<br>热含量 ' + num(heat, 1) + '<br>'
  }
  return (
    '<details id="zBalance" class="z-block"><summary>物质与热量账</summary>' +
    detail +
    '<b>全场 · 累计变化</b><br>' +
    rows
      .filter(([, v]) => v)
      .map(([k, v]) => k + '　' + v)
      .join('<br>') +
    '<br>板面热输入 ' +
    num(l.heatIn, 1) +
    ' · 输出 ' +
    num(l.heatOut, 1) +
    '<br>进料焓 ' +
    num(l.carriedIn, 1) +
    ' · 出料焓 ' +
    num(l.carriedOut, 1) +
    '<br>大气净输入 ' +
    num(l.atmosphericHeat, 1) +
    ' · 地表换热 ' +
    num(l.groundHeat, 1) +
    '<br>泵出口升温耗热 ' +
    num(l.pumpHeat, 1) +
    '<br>净汽化潜热（参考态） ' +
    num(l.latent, 1) +
    '<small>热量用游戏单位。固体按占位，固液转换量按等效液体升计。</small></details>'
  )
}
