import { game } from '@/app/session'
import { formatPower } from '@/core/format'
import { BAILOUT_COIN_FLOOR, BAILOUT_INTERVAL_SEC, DIR_ARROWS } from '@/data/balance'
import { MAIN_STAGES } from '@/data/stages'
import { formatGoalProgressText, getStageSummary } from '@/progression/stages'
import { element } from '@/ui/dom'
import { ui } from '@/ui/state'

export function showToast(msg: string) {
  const el = element('toast')
  el.textContent = msg
  el.classList.add('show')
  if (ui.toastTimer) clearTimeout(ui.toastTimer)
  ui.toastTimer = window.setTimeout(() => el.classList.remove('show'), 2100)
}

export function updateHUD() {
  const coinEl = element('coinDisplay')
  const bailoutActive = !game.runtime.creativeMode && game.economy.coins < BAILOUT_COIN_FLOOR
  coinEl.textContent = game.runtime.creativeMode
    ? '💰 创造 ∞'
    : bailoutActive
      ? `💰 $${game.economy.coins} ↑`
      : `💰 $${game.economy.coins}`
  coinEl.title = bailoutActive
    ? `低资金保底回费中：每 ${BAILOUT_INTERVAL_SEC}s 自动补贴 +$1，直至恢复至 $${BAILOUT_COIN_FLOOR}`
    : '当前可用金币（低于 $50 时交易中心自动缓慢补贴保底）'
  const btnCr = element('btnCreative', 'button')
  if (btnCr) {
    btnCr.classList.toggle('active', game.runtime.creativeMode)
    btnCr.title = game.runtime.creativeMode
      ? '创造模式：已开启（免费建造，点此关闭）'
      : '创造模式：已关闭（点此开启免费建造）'
  }

  const now = performance.now()
  ui.incomeLog = ui.incomeLog.filter((e) => now - e.time <= 15000)
  const recentSum = ui.incomeLog.reduce((s, e) => s + e.amount, 0)
  const perMin = Math.round(recentSum * 4)
  element('rateDisplay').textContent = '+$' + perMin + '/分'

  const pEl = element('powerDisplay')
  if (pEl) {
    pEl.textContent = `⚡ ${formatPower(game.world.powerState.totalSupply)}/${formatPower(game.world.powerState.totalDemand)}`
    pEl.className =
      'power-pill' +
      (game.world.powerState.totalDemand === 0
        ? ''
        : game.world.powerState.totalSupply >= game.world.powerState.totalDemand
          ? ''
          : game.world.powerState.totalSupply > 0
            ? ' warn'
            : ' bad')
  }

  const { stage: st, doneCount, pct, focusGoal } = getStageSummary(game)
  element('orderBadge').textContent = st.isEndless
    ? `📜 自由合同`
    : `阶段 ${st.num}/${MAIN_STAGES.length} · ${st.title}${st.num === 1 ? ' · 点此看步骤' : ''}`
  element('orderTitle').textContent = st.isEndless
    ? `${focusGoal.label} (${formatGoalProgressText(game, focusGoal)})`
    : `[${doneCount}/${st.reqCount}] ${focusGoal.label} (${formatGoalProgressText(game, focusGoal)})`
  element('orderReward').textContent = '+$' + st.reward
  element('orderFill').style.width = pct + '%'

  element('dirChip').textContent = DIR_ARROWS[game.runtime.placeDir] ?? ''
  element('pauseBanner').classList.toggle('show', game.runtime.paused)
  element('btnPause', 'button').textContent = game.runtime.paused ? '▶' : '⏸'
  element('btnPause', 'button').classList.toggle('warn', game.runtime.paused)
  element('btnSpeed', 'button').textContent = game.runtime.speedMult + 'x'
  element('btnSpeed', 'button').classList.toggle('active', game.runtime.speedMult > 1)
  element('btnMute', 'button').textContent = ui.muted ? '🔇' : '🔊'
  element('btnPowerView', 'button').classList.toggle('active', ui.showPowerOverlay)
  const thBtn = element('btnThermalView', 'button')
  if (thBtn) thBtn.classList.toggle('active', ui.showThermalOverlay)
}
