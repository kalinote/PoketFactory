import { game } from '@/app/session'
import { formatMass, formatVolume, getItemVolumeCm3 } from '@/buildings/items'
import { ITEMS } from '@/data/items'
import { FLUIDS } from '@/data/fluids'
import { element } from '@/ui/dom'
import { tokenIcon } from '@/ui/guide/library'
import { incomeBars } from '@/ui/income'
import { ui } from '@/ui/state'

let kind = 'solid'
let selectedBar: number | null = null
const barLabel = (i: number) => `${(12 - i) * 5}–${(11 - i) * 5} 秒前`
function inspectBar(i: number | null) {
  selectedBar = i
  const chart = element('hubBars')
  for (const [index, bar] of Array.from(chart.children).entries()) {
    bar.classList.toggle('highlight', index === i)
  }
  element('hubTime').textContent =
    i === null ? '本次运行 · 每格 5 秒 · 游戏时间' : (chart.children[i]?.getAttribute('title') ?? '')
}
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
export function renderHubStats() {
  const bars = incomeBars(ui.incomeLog, game.runtime.telemetrySec)
  const peak = Math.max(...bars, 1)
  element('hubIncome').textContent = '$' + number.format(bars.reduce((a, b) => a + b, 0))
  element('hubBars').innerHTML = bars
    .map(
      (v, i) =>
        `<div title="${barLabel(i)} · $${number.format(v)}"><i style="height:${(v / peak) * 100}%"></i>${v === peak && i === bars.lastIndexOf(peak) ? `<small>${number.format(v)}</small>` : ''}</div>`,
    )
    .join('')
  inspectBar(selectedBar)
  let count = 0,
    mass = 0,
    volume = 0,
    value = 0
  const rows = []
  for (const [key, n] of Object.entries(game.economy.deliveredCounts)) {
    const item = ITEMS[key]
    if (!item || n <= 0) continue
    const g = n * item.massG,
      cm3 = n * getItemVolumeCm3(key)
    count += n
    mass += g
    volume += cm3
    value += n * item.value
    if (kind === 'solid')
      rows.push({
        key,
        n,
        name: item.name,
        color: item.color,
        meta: `${formatMass(g)} · ${formatVolume(cm3)} · 标准 $${number.format(n * item.value)}`,
      })
  }
  for (const [key, n] of Object.entries(game.economy.deliveredFluids)) {
    const fluid = FLUIDS[key]
    if (fluid?.kind === kind && n > 0)
      rows.push({ key, n, name: fluid.name, color: fluid.color, meta: fluid.formula })
  }
  element('hubTotalCount').textContent = number.format(count) + ' 件'
  element('hubTotalMass').textContent = formatMass(mass)
  element('hubTotalVol').textContent = formatVolume(volume)
  element('hubTotalCoins').textContent = '$' + number.format(value)
  rows.sort((a, b) => b.n - a.n)
  const max = rows[0]?.n ?? 1
  const unit = kind === 'solid' ? '件' : kind === 'gas' ? 'SL' : 'L'
  element('hubStatsList').innerHTML =
    rows
      .map(
        (r) => `<div class="cargo-row">${tokenIcon(r.key, kind !== 'solid')}
    <div><div>${r.name}<strong>${r.n < 0.01 ? '&lt;0.01' : number.format(r.n)} ${unit}</strong></div>
    <div class="cargo-bar"><i style="width:${(r.n / max) * 100}%;background:${r.color}"></i></div><small>${r.meta}</small></div></div>`,
      )
      .join('') ||
    `<p class="book-empty">${kind === 'solid' ? '将传送带接入交易中心，交付第一件物品。' : '用管道或罐装机向交易中心交付' + (kind === 'gas' ? '气体' : '液体') + '。'}</p>`
}

export function openHubStatsModal() {
  const buttons = element('hubKinds').querySelectorAll('button')
  function select(next: string) {
    kind = next
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === kind)))
    element('hubStatsList').scrollTop = 0
    renderHubStats()
  }
  buttons.forEach((b) => (b.onclick = () => select(b.dataset.kind ?? 'solid')))
  selectedBar = null
  const chart = element('hubBars')
  chart.onpointerdown = chart.onpointermove = (e) => {
    const rect = chart.getBoundingClientRect()
    inspectBar(Math.max(0, Math.min(11, Math.floor((12 * (e.clientX - rect.left)) / rect.width))))
  }
  chart.onpointerleave = chart.onpointercancel = () => inspectBar(null)
  select('solid')
  element('hubModal').classList.add('show')
}
