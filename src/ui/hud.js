import { BAILOUT_COIN_FLOOR, BAILOUT_INTERVAL_SEC, DIR_ARROWS } from '@/data/balance'
import { MAIN_STAGES } from '@/data/stages'
import { formatGoalProgressText, getStageSummary } from '@/progression/stages'
import { formatPower } from '@/core/format'
import { game } from '@/app/session'
import { ui } from '@/ui/state'

export function showToast(msg) {
  const el = document.getElementById('toast')
  el.textContent = msg
  el.classList.add('show')
  if (ui.toastTimer) clearTimeout(ui.toastTimer)
  ui.toastTimer = setTimeout(() => el.classList.remove('show'), 2100)
}

export function updateHUD() {
  const coinEl = document.getElementById('coinDisplay')
  const bailoutActive = !game.runtime.creativeMode && game.economy.coins < BAILOUT_COIN_FLOOR
  coinEl.textContent = game.runtime.creativeMode
    ? '💰 创造 ∞'
    : bailoutActive
      ? `💰 $${game.economy.coins} ↑`
      : `💰 $${game.economy.coins}`
  coinEl.title = bailoutActive
    ? `低资金保底回费中：每 ${BAILOUT_INTERVAL_SEC}s 自动补贴 +$1，直至恢复至 $${BAILOUT_COIN_FLOOR}`
    : '当前可用金币（低于 $50 时交易中心自动缓慢补贴保底）'
  const btnCr = document.getElementById('btnCreative')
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
  document.getElementById('rateDisplay').textContent = '+$' + perMin + '/分'

  const pEl = document.getElementById('powerDisplay')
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
  document.getElementById('orderBadge').textContent = st.isEndless
    ? `📜 自由合同`
    : `阶段 ${st.num}/${MAIN_STAGES.length} · ${st.title}`
  document.getElementById('orderTitle').textContent = st.isEndless
    ? `${focusGoal.label} (${formatGoalProgressText(game, focusGoal)})`
    : `[${doneCount}/${st.reqCount}] ${focusGoal.label} (${formatGoalProgressText(game, focusGoal)})`
  document.getElementById('orderReward').textContent = '+$' + st.reward
  document.getElementById('orderFill').style.width = pct + '%'

  document.getElementById('dirChip').textContent = DIR_ARROWS[game.runtime.placeDir]
  document.getElementById('pauseBanner').classList.toggle('show', game.runtime.paused)
  document.getElementById('btnPause').textContent = game.runtime.paused ? '▶' : '⏸'
  document.getElementById('btnPause').classList.toggle('warn', game.runtime.paused)
  document.getElementById('btnSpeed').textContent = game.runtime.speedMult + 'x'
  document.getElementById('btnSpeed').classList.toggle('active', game.runtime.speedMult > 1)
  document.getElementById('btnMute').textContent = ui.muted ? '🔇' : '🔊'
  document.getElementById('btnPowerView').classList.toggle('active', ui.showPowerOverlay)
  const thBtn = document.getElementById('btnThermalView')
  if (thBtn) thBtn.classList.toggle('active', ui.showThermalOverlay)
}
