import { game } from '@/app/session'
import { ensureAudio, sfxDemolish } from '@/audio/effects'
import { formatMass, formatVolume, getBeltItemMetrics } from '@/buildings/items'
import { formatTemp, tempColor } from '@/core/format'
import type { Belt } from '@/core/types/building'
import { ITEMS } from '@/data/items'
import { saveGame } from '@/persistence/local'
import { render } from '@/rendering/renderer'
import { evalSolidEntity, formatEntityTags } from '@/simulation/chemistry/materials'
import { element } from '@/ui/dom'
import { itemChipHtml } from '@/ui/guide/recipes'
import { showToast } from '@/ui/hud'
import { ui } from '@/ui/state'

export function renderBeltItemBox(b: Belt, refresh: () => void) {
  const invBox = element('storageInvBox')
  if (!invBox) return
  const m = b.item ? getBeltItemMetrics(b.item) : null
  const ev = b.item ? evalSolidEntity(b.item) : null
  const sig =
    m && b.item
      ? `${b.item.type}:${b.item.mat?.origin ?? ''}:${b.item.mat?.sealBar ?? ''}:${ev ? ev.fullName : ''}:${Math.round(m.massG)}:${Math.round(m.temp / 5)}`
      : 'EMPTY'
  if (sig === ui.beltItemLastSig) return
  ui.beltItemLastSig = sig

  if (!m || !b.item) {
    invBox.innerHTML = `<div style="text-align:center;color:#93a4c3;font-size:11px;padding:6px 0;">传送带上当前无物品</div>`
    return
  }

  invBox.innerHTML = ''
  const row = document.createElement('div')
  row.className = 'storage-inv-row'

  const main = document.createElement('div')
  main.className = 'storage-inv-main'
  const tagTxt = ev ? formatEntityTags(ev.tags) : ''
  const nameChip =
    b.item.mat && ev
      ? `<span style="display:inline-flex;align-items:center;gap:4px;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${ev.color};border:1px solid ${ev.stroke};"></span><strong style="color:#e2e8f0;">${ev.fullName}</strong><span style="color:#94a3b8;font-size:10px;">(${ev.formula})</span></span>`
      : itemChipHtml(b.item.type)
  const mat = b.item.mat
  const origin =
    mat?.origin === 'machined'
      ? '机加工 · '
      : mat?.origin === 'cast'
        ? '铸造 · '
        : mat?.sealBar !== undefined
          ? '封罐 ' + mat.sealBar.toFixed(2) + ' bar · '
          : ''
  const propLine = ev
    ? `${origin}熔点 <strong style="color:#fbbf24;">${ev.meltC}°C</strong> · 强度 <strong style="color:#38bdf8;">${ev.strength}</strong>${tagTxt ? ` · <span style="color:#a78bfa;">${tagTxt}</span>` : ''}`
    : ''
  main.innerHTML = `
          <div style="display:flex;flex-direction:column;gap:2px;min-width:0;">
            <span>${nameChip} <strong style="color:#34d399;margin-left:4px;">${formatMass(m.massG)}</strong> <span style="color:${m.state.color};font-size:10px;border:1px solid rgba(148,163,184,0.3);border-radius:4px;padding:0 4px;margin-left:3px;">${m.state.name}</span></span>
            <span style="font-size:11px;color:#93a4c3;">温度 <strong style="color:${tempColor(m.temp)};">${formatTemp(m.temp)}</strong> · 体积 <strong style="color:#a78bfa;">${formatVolume(m.volCm3)}</strong> · ρ${m.density}g/cm³</span>
            ${propLine ? `<span style="font-size:11px;color:#93a4c3;">${propLine}</span>` : ''}
          </div>
        `

  const delBtn = document.createElement('button')
  delBtn.className = 'inv-del-btn'
  delBtn.textContent = '删除物品'
  delBtn.addEventListener('click', () => {
    ensureAudio()
    if (!b.item) return
    const nm = ITEMS[b.item.type]?.name ?? b.item.type
    b.item = null
    ui.beltItemLastSig = ''
    sfxDemolish()
    saveGame(game)
    refresh()
    render()
    showToast(`已删除传送带上的 ${nm}`)
  })
  main.appendChild(delBtn)

  row.appendChild(main)
  invBox.appendChild(row)
}
