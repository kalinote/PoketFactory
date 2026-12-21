import { ITEMS } from '@/data/items'
import { formatMass, formatVolume, getItemVolumeCm3 } from '@/buildings/items'
import { game } from '@/app/session'
import { itemChipHtml } from '@/ui/guide/recipes'

export function openHubStatsModal() {
  const listEl = document.getElementById('hubStatsList')
  let totalCount = 0
  let totalCoins = 0
  let totalMassG = 0
  let totalVolCm3 = 0
  const entries = Object.keys(ITEMS)
    .map((key) => {
      const def = ITEMS[key]
      const count = game.economy.deliveredCounts[key] || 0
      const revenue = count * def.value
      const massG = count * (def.massG || 0)
      const volCm3 = count * getItemVolumeCm3(key)
      totalCount += count
      totalCoins += revenue
      totalMassG += massG
      totalVolCm3 += volCm3
      return { key, def, count, revenue, massG, volCm3 }
    })
    .filter((e) => e.count > 0)
  entries.sort((a, b) => b.count - a.count || a.def.value - b.def.value)

  document.getElementById('hubTotalCount').textContent = totalCount + ' 个'
  document.getElementById('hubTotalMass').textContent = formatMass(totalMassG)
  document.getElementById('hubTotalVol').textContent = formatVolume(totalVolCm3)
  document.getElementById('hubTotalCoins').textContent = '$' + totalCoins

  if (entries.length === 0) {
    listEl.innerHTML = `<div style="text-align:center;color:#93a4c3;font-size:12px;padding:18px 0;">尚未向交易中心交付过物品</div>`
  } else {
    listEl.innerHTML = entries
      .map(
        (e) => `
            <div class="goal-row">
              <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                <span>${itemChipHtml(e.key)}</span>
                <span style="color:#93a4c3;font-size:10px;">ρ${e.def.density}</span>
              </div>
              <div style="display:flex;align-items:center;gap:7px;flex-shrink:0;">
                <span style="font-weight:700;color:#e2e8f0;">×${e.count}</span>
                <span style="font-weight:700;color:#34d399;font-size:11px;">${formatMass(e.massG)}</span>
                <span style="font-weight:700;color:#a78bfa;font-size:11px;">${formatVolume(e.volCm3)}</span>
                <span style="font-weight:800;color:#fbbf24;min-width:38px;text-align:right;">$${e.revenue}</span>
              </div>
            </div>
          `,
      )
      .join('')
  }
  document.getElementById('hubModal').classList.add('show')
}
