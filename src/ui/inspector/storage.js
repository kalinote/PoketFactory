import { ITEMS } from '@/data/items'
import {
  formatMass,
  formatVolume,
  getItemVolumeCm3,
  storageItemKey,
  storageItemTemp,
} from '@/buildings/items'
import { formatTemp, tempColor } from '@/core/format'
import { game } from '@/app/session'
import { getMatterState } from '@/simulation/chemistry/phase'
import { itemChipHtml } from '@/ui/guide/recipes'
import { saveGame } from '@/persistence/local'
import { sfxDemolish } from '@/audio/effects'
import { showToast } from '@/ui/hud'
import { ui } from '@/ui/state'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'

function removeStorageItems(b, itemKey, amount) {
  if (!b || b.type !== 'storage' || amount <= 0) return 0
  let removed = 0
  const next = []
  for (let i = 0; i < b.items.length; i++) {
    if (storageItemKey(b.items[i]) === itemKey && removed < amount) {
      removed++
    } else {
      next.push(b.items[i])
    }
  }
  b.items = next
  if (removed > 0) {
    sfxDemolish()
    saveGame(game)
    ui.storageLastSig = ''
    updateInspectorStatusOnly()
    const nm = ITEMS[itemKey] ? ITEMS[itemKey].name : itemKey
    showToast(`已删除 ${nm} ×${removed}`)
  }
  return removed
}

export function renderStorageInventoryBox(b) {
  const invBox = document.getElementById('storageInvBox')
  if (!invBox) return
  const counts = {}
  const tempSums = {}
  for (const it of b.items) {
    const k = storageItemKey(it)
    counts[k] = (counts[k] || 0) + 1
    tempSums[k] = (tempSums[k] || 0) + storageItemTemp(it)
  }
  const entries = Object.entries(counts).sort((a, c) => c[1] - a[1])
  const sig =
    entries.map(([k, v]) => k + ':' + v + ':' + Math.round(tempSums[k] / v / 5)).join('|') +
    '#' +
    (ui.storageCustomItemKey || '')
  if (sig === ui.storageLastSig) return
  ui.storageLastSig = sig

  if (entries.length === 0) {
    ui.storageCustomItemKey = null
    invBox.innerHTML = `<div style="text-align:center;color:#93a4c3;font-size:11px;padding:6px 0;">缓存箱内暂无物品</div>`
    return
  }

  invBox.innerHTML = ''
  for (const [key, cnt] of entries) {
    const row = document.createElement('div')
    row.className = 'storage-inv-row'

    const main = document.createElement('div')
    main.className = 'storage-inv-main'
    const rowMassG = cnt * ((ITEMS[key] && ITEMS[key].massG) || 0)
    const rowVol = cnt * getItemVolumeCm3(key)
    const avgT = tempSums[key] / cnt
    const stObj = getMatterState(key, avgT)
    main.innerHTML = `<div style="display:flex;flex-direction:column;gap:1px;min-width:0;"><span>${itemChipHtml(key)} <strong style="color:#e2e8f0;margin-left:3px;">×${cnt}</strong> <span style="color:${stObj.color};font-size:10px;border:1px solid rgba(148,163,184,0.3);border-radius:4px;padding:0 4px;margin-left:2px;">${stObj.name}</span></span><span style="color:#93a4c3;font-size:10px;">${formatMass(rowMassG)} · ${formatVolume(rowVol)} · <strong style="color:${tempColor(avgT)};">${formatTemp(avgT)}</strong></span></div>`

    const acts = document.createElement('div')
    acts.className = 'storage-inv-actions'

    const btn1 = document.createElement('button')
    btn1.className = 'inv-del-btn'
    btn1.textContent = '-1'
    btn1.addEventListener('click', () => removeStorageItems(b, key, 1))
    acts.appendChild(btn1)

    const btnCustom = document.createElement('button')
    btnCustom.className = 'inv-del-btn custom'
    btnCustom.textContent = '指定'
    btnCustom.addEventListener('click', () => {
      ui.storageCustomItemKey = ui.storageCustomItemKey === key ? null : key
      ui.storageLastSig = ''
      renderStorageInventoryBox(b)
    })
    acts.appendChild(btnCustom)

    const btnAll = document.createElement('button')
    btnAll.className = 'inv-del-btn'
    btnAll.textContent = '全删'
    btnAll.addEventListener('click', () => {
      if (ui.storageCustomItemKey === key) ui.storageCustomItemKey = null
      removeStorageItems(b, key, cnt)
    })
    acts.appendChild(btnAll)

    main.appendChild(acts)
    row.appendChild(main)

    if (ui.storageCustomItemKey === key) {
      const crow = document.createElement('div')
      crow.className = 'storage-custom-row'

      const lbl = document.createElement('span')
      lbl.style.cssText = 'font-size:11px;color:#93a4c3;'
      lbl.textContent = '删除数量:'
      crow.appendChild(lbl)

      const inp = document.createElement('input')
      inp.type = 'number'
      inp.min = '1'
      inp.max = String(cnt)
      inp.value = String(Math.min(5, cnt))
      inp.className = 'storage-qty-input'
      crow.appendChild(inp)

      const okBtn = document.createElement('button')
      okBtn.className = 'inv-del-btn'
      okBtn.textContent = '确认删除'
      okBtn.addEventListener('click', () => {
        const qty = Math.max(1, Math.min(cnt, parseInt(inp.value, 10) || 1))
        ui.storageCustomItemKey = null
        removeStorageItems(b, key, qty)
      })
      crow.appendChild(okBtn)

      row.appendChild(crow)
    }

    invBox.appendChild(row)
  }
}
