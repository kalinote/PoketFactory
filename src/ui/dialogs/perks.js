import { ENG_PERKS } from '@/data/stages'
import { game } from '@/app/session'
import { renderGoalsTab } from '@/ui/guide/goals'
import { saveGame } from '@/persistence/local'
import { sfxOrder } from '@/audio/effects'
import { showToast, updateHUD } from '@/ui/hud'

export function openPerkChoiceModal(choices, stageNum) {
  if (!choices || choices.length === 0) return
  game.progress.pendingPerkChoices = choices
  const modal = document.getElementById('perkModal')
  const gridEl = document.getElementById('perkChoiceGrid')
  const titleEl = document.getElementById('perkModalTitle')
  if (!modal || !gridEl) return
  if (titleEl)
    titleEl.textContent = stageNum ? `🏆 阶段 ${stageNum} 突破 · 选择 1 项工程专精` : '🏆 选择 1 项工程专精'
  gridEl.innerHTML = ''
  choices.forEach((pid) => {
    const p = ENG_PERKS.find((x) => x.id === pid)
    if (!p) return
    const card = document.createElement('div')
    card.className = 'perk-choice-card'
    card.innerHTML = `
            <div style="font-size:22px;">${p.icon}</div>
            <div style="font-size:13px;font-weight:800;color:#e0f2fe;">${p.name}</div>
            <div style="font-size:11px;color:#94a3b8;line-height:1.45;">${p.desc}</div>
          `
    card.addEventListener('click', () => {
      if (!game.progress.activePerks.includes(p.id)) game.progress.activePerks.push(p.id)
      game.progress.pendingPerkChoices = []
      modal.classList.remove('show')
      sfxOrder()
      showToast(`🛠️ 已激活专精：${p.icon} ${p.name}`)
      saveGame(game)
      updateHUD()
      if (document.getElementById('recipesModal')?.classList.contains('show')) renderGoalsTab()
    })
    gridEl.appendChild(card)
  })
  modal.classList.add('show')
}
