import { ENG_PERKS, MAIN_STAGES } from '@/data/stages'
import { ensureFreeContracts, hasPerk } from '@/progression/contracts'
import {
  formatGoalProgressText,
  getGoalProgressValue,
  getStageSummary,
  isGoalComplete,
} from '@/progression/stages'
import { game } from '@/app/session'
import { saveGame } from '@/persistence/local'
import { sfxRotate } from '@/audio/effects'
import { updateHUD } from '@/ui/hud'

export function renderGoalsTab() {
  const { stage: st, doneCount, pct } = getStageSummary(game)
  const hero = document.getElementById('goalHero')
  const branchHtml = st.goals
    .map((g) => {
      const done = isGoalComplete(game, g)
      const gPct = Math.min(100, Math.round((getGoalProgressValue(game, g) / Math.max(1, g.target)) * 100))
      const typeTag = g.kind.startsWith('steady')
        ? '⚡ 稳态'
        : g.kind.startsWith('fluid')
          ? '🧪 流体直输'
          : g.kind === 'entity_match'
            ? '⚙️ 物性条件'
            : '📦 交付'
      return `
            <div style="padding:6px 8px;border-radius:8px;background:rgba(15,23,42,0.75);border:1px solid ${done ? 'rgba(52,211,153,0.5)' : '#263552'};margin-top:6px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;">
                <span style="font-weight:700;color:${done ? '#34d399' : '#e2e8f0'};">${done ? '✓ ' : ''}${g.label}</span>
                <span style="font-size:11px;color:#93a4c3;flex-shrink:0;">${typeTag} · <strong style="color:${done ? '#34d399' : '#38bdf8'};">${formatGoalProgressText(game, g)}</strong></span>
              </div>
              <div class="progress-track" style="height:4px;margin-top:5px;">
                <div class="progress-fill" style="width:${gPct}%;background:${done ? '#34d399' : ''};"></div>
              </div>
            </div>
          `
    })
    .join('')

  hero.innerHTML = `
          <div class="goal-hero-top">
            <div>
              <span class="order-badge">${st.isEndless ? `无尽扩展` : `阶段 ${st.num}/${MAIN_STAGES.length} · ${st.title}`}</span>
              <div style="font-size:13px;font-weight:700;color:#cbd5e1;margin-top:4px;">
                ${st.subtitle}（完成 ${doneCount}/${st.reqCount} 项即可晋级）
              </div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:11px;color:#93a4c3;">阶段奖励</div>
              <div style="font-size:15px;font-weight:800;color:#fbbf24;">+$${st.reward}</div>
            </div>
          </div>
          <div class="progress-track" style="height:6px;margin-bottom:4px;">
            <div class="progress-fill" style="width:${pct}%;"></div>
          </div>
          ${branchHtml}
        `

  const listEl = document.getElementById('goalList')
  const rows = MAIN_STAGES.map((ms, idx) => {
    const isDone = idx < game.progress.stageIndex
    const isCur = idx === game.progress.stageIndex
    const cls = isDone ? 'done' : isCur ? 'current' : ''
    const status = isDone ? '✓ 已通关' : isCur ? '进行中' : '待解锁'
    return `
            <div class="goal-row ${cls}">
              <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                <span style="font-weight:800;color:${isCur ? '#38bdf8' : '#93a4c3'};">阶段 ${ms.num}</span>
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;">${ms.title}</span>
                <span style="font-size:11px;color:#93a4c3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">· ${ms.subtitle}</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                <span style="color:#fbbf24;font-weight:700;">+$${ms.reward}</span>
                <span style="font-size:11px;color:${isDone ? '#34d399' : isCur ? '#38bdf8' : '#93a4c3'};">${status}</span>
              </div>
            </div>
          `
  })
  listEl.innerHTML = rows.join('')

  // Render active engineering perks
  const perkSec = document.getElementById('activePerksSection')
  const perkRow = document.getElementById('activePerksRow')
  if (perkSec && perkRow) {
    if (game.progress.activePerks.length > 0) {
      perkSec.style.display = 'block'
      perkRow.innerHTML = game.progress.activePerks
        .map((pid) => {
          const p = ENG_PERKS.find((x) => x.id === pid)
          return p ? `<span class="perk-chip" title="${p.desc}">${p.icon} ${p.name}</span>` : ''
        })
        .join('')
    } else {
      perkSec.style.display = 'none'
    }
  }

  // Render Free Contract Board after Stage 5
  const ctSec = document.getElementById('freeContractSection')
  const ctGrid = document.getElementById('freeContractGrid')
  if (ctSec && ctGrid) {
    if (game.progress.stageIndex >= MAIN_STAGES.length) {
      ensureFreeContracts(game)
      ctSec.style.display = 'block'
      ctGrid.innerHTML = ''
      game.progress.freeContracts.forEach((ct, idx) => {
        const isAct = idx === game.progress.selectedContractIdx
        const rew = Math.round((ct.reward || 800) * (hasPerk(game, 'trade_protocol') ? 1.35 : 1.0))
        const card = document.createElement('div')
        card.className = 'contract-card' + (isAct ? ' active' : '')
        card.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;">
                  <span style="font-weight:800;color:${isAct ? '#38bdf8' : '#93a4c3'};">${isAct ? '🎯 追踪中' : '点击接取'}</span>
                  <span style="font-weight:800;color:#fbbf24;">+$${rew}</span>
                </div>
                <div style="font-size:12px;font-weight:700;color:#e2e8f0;">${ct.label}</div>
                <div style="font-size:11px;color:#94a3b8;">目标：${ct.target}${ct.unit || ''}</div>
              `
        card.addEventListener('click', () => {
          if (game.progress.selectedContractIdx !== idx) {
            game.progress.selectedContractIdx = idx
            game.progress.stageProg = {}
            sfxRotate()
            saveGame(game)
            updateHUD()
            renderGoalsTab()
          }
        })
        ctGrid.appendChild(card)
      })
    } else {
      ctSec.style.display = 'none'
    }
  }
}
