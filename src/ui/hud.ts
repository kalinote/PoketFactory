import { refreshReview } from './routes'
import { nextTask } from './guidance'
import { game } from '@/app/session'
import { formatPower } from '@/core/format'
import { BAILOUT_COIN_FLOOR, BAILOUT_INTERVAL_SEC, DIR_ARROWS } from '@/data/balance'
import { MAIN_STAGES } from '@/data/stages'
import { formatGoalProgressText, getStageSummary, isGoalComplete } from '@/progression/stages'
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
  // The factory can earn the missing construction cost during review.
  if (ui.pendingRoute && element('routeConfirm', 'button').disabled !== !!ui.pendingRoute.reason(game))
    refreshReview()
  const coinEl = element('coinDisplay')
  const bailoutActive = !game.runtime.creativeMode && game.economy.coins < BAILOUT_COIN_FLOOR
  const funds = game.economy.coins
  const amount = ui.viewW <= 650 && funds >= 10000 ? (funds / 10000).toFixed(1) + '万' : String(funds)
  coinEl.textContent = game.runtime.creativeMode
    ? '创造 ∞'
    : bailoutActive
      ? `$${game.economy.coins} ↑`
      : `$${amount}`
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

  const recentSum = ui.incomeLog.reduce(
    (s, e) => (game.runtime.telemetrySec - e.time < 15 ? s + e.amount : s),
    0,
  )
  const perMin = Math.round(recentSum * 4)
  element('rateDisplay').textContent = '+$' + perMin + '/分'

  const pEl = element('powerDisplay')
  if (pEl) {
    const { totalSupply, totalDemand } = game.world.powerState
    const supply = formatPower(totalSupply),
      demand = formatPower(totalDemand)
    pEl.textContent = (supply.slice(-2) === demand.slice(-2) ? supply.slice(0, -2) : supply) + ' / ' + demand
    const label = game.world.space.levels.size ? '本层电网图层' : '电网图层'
    const network = element('btnPowerView')
    network.setAttribute('aria-label', `${label}，供电 ${supply}，需求 ${demand}`)
    network.title = game.world.space.levels.size
      ? '显示本层供电范围 (P) · 在仪表中查看各层用电'
      : '显示供电范围 (P)'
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
  if (!element('taskDrawer').hidden) {
    const steps = element('taskSteps')
    const labels: Record<string, string> = {
      s1_iron: '交付铁矿',
      s1_ore_cu: '交付铜矿',
      s1_power: '带载供电 ≥ 40 kW',
    }
    const rows = st.goals.map((goal) => {
      const row = document.createElement('div')
      const status = document.createElement('strong')
      row.textContent = labels[goal.id] ?? goal.label
      status.textContent = isGoalComplete(game, goal) ? '已完成' : formatGoalProgressText(game, goal)
      row.append(status)
      return row
    })
    steps.replaceChildren(...rows)
  }
  const guide = nextTask()
  element('orderBadge').textContent = st.isEndless
    ? '自由合同'
    : `${st.num}/${MAIN_STAGES.length} ${st.title} · ${doneCount}/${st.reqCount}`
  element('orderTitle').textContent =
    guide?.title ?? `${focusGoal.label} · ${formatGoalProgressText(game, focusGoal)}`
  element('track').hidden = !guide
  element('track').textContent = guide?.action ?? ''
  element('orderReward').textContent = '+$' + st.reward + ' ›'
  element('orderFill').style.width = pct + '%'

  element('dirChip').textContent = DIR_ARROWS[game.runtime.placeDir] ?? ''
  element('pauseBanner').classList.toggle('show', game.runtime.paused)

  element('btnPause', 'button').classList.toggle('warn', game.runtime.paused)
  element('btnSpeed', 'button').textContent = game.runtime.speedMult + 'x'
  element('btnSpeed', 'button').classList.toggle('active', game.runtime.speedMult > 1)
  element('soundState').textContent = ui.muted ? '关' : '开'
  element('btnPowerView', 'button').classList.toggle('active', ui.showPowerOverlay)
  const thBtn = element('btnThermalView', 'button')
  if (thBtn) thBtn.classList.toggle('active', ui.showThermalOverlay)
}
