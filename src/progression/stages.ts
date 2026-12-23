import { isChamber } from '@/buildings/guards'
import { requiredAt } from '@/core/collections'
import type { GameState, Goal, Stage } from '@/core/types/game'
import type { Amounts, Material } from '@/core/types/material'
import { COLS, ROWS } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { BASE_ORDERS, FLUID_HUB_VALUE } from '@/data/recipes'
import { MAIN_STAGES } from '@/data/stages'
import { ensureFreeContracts, hasPerk, pickContractTemplate, rollPerkChoices } from '@/progression/contracts'
import { getMissionPower } from '@/progression/power'
import { countDelivery, rateText, tickRate } from '@/progression/rate'
import { matchEntityPredicate } from '@/simulation/chemistry/materials'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { getBuildingAt } from '@/world/grid'

export function getOrderSpec(idx: number) {
  if (idx < BASE_ORDERS.length) return { ...requiredAt(BASE_ORDERS, idx), num: idx + 1 }
  const cycle = ['iron_ingot', 'copper_ingot', 'gear', 'circuit', 'core'] as const
  const item = requiredAt(cycle, (idx - BASE_ORDERS.length) % cycle.length)
  const tier = Math.floor((idx - BASE_ORDERS.length) / cycle.length) + 1
  const baseCount = item === 'core' ? 6 : item === 'circuit' ? 12 : 16
  const target = baseCount + tier * 4
  const reward = Math.round(target * ITEMS[item].value * 1.4)
  return { item, target, reward, num: idx + 1 }
}

export function mapLegacyOrderIndexToStage(oldIdx: number) {
  if (oldIdx <= 0) return 0
  if (oldIdx <= 2) return 1
  if (oldIdx <= 4) return 2
  if (oldIdx === 5) return 3
  return 4
}

export function getCurrentStageSpec(game: GameState): Stage {
  if (game.progress.stageIndex < MAIN_STAGES.length) return requiredAt(MAIN_STAGES, game.progress.stageIndex)
  ensureFreeContracts(game)
  const ct =
    game.progress.freeContracts[game.progress.selectedContractIdx] ??
    requiredAt(game.progress.freeContracts, 0)
  const mult = hasPerk(game, 'trade_protocol') ? 1.35 : 1.0
  const reward = Math.round((ct.reward || 800) * mult)
  return {
    id: ct.id,
    num: game.progress.stageIndex + 1,
    title: '自由合同',
    subtitle: `已通关 ${MAIN_STAGES.length} 阶段主线 · 自由接单`,
    isEndless: true,
    reqCount: 1,
    reward,
    goals: [ct],
  }
}

export function getGoalProgressValue(game: GameState, goal: Goal) {
  if (!goal) return 0
  if (goal.id === 'endless_goal') return game.progress.orderProgress
  if (goal.kind === 'fluid_pair') {
    const v0 = game.progress.stageProg[goal.id + '_' + goal.fluids[0]] || 0
    const v1 = game.progress.stageProg[goal.id + '_' + goal.fluids[1]] || 0
    return Math.min(v0, v1)
  }
  return game.progress.stageProg[goal.id] || 0
}

export function isGoalComplete(game: GameState, goal: Goal) {
  return getGoalProgressValue(game, goal) >= goal.target - 1e-6
}

export function formatGoalProgressText(game: GameState, goal: Goal) {
  const val = getGoalProgressValue(game, goal)
  if (goal.kind === 'delivery_rate') return rateText(game, goal)
  const tgt = goal.target
  if (goal.kind === 'fluid_pair') {
    const f0 = goal.fluids[0],
      f1 = goal.fluids[1]
    const v0 = Math.min(tgt, Math.round(game.progress.stageProg[goal.id + '_' + f0] || 0))
    const v1 = Math.min(tgt, Math.round(game.progress.stageProg[goal.id + '_' + f1] || 0))
    return `${FLUIDS[f0]?.formula || f0} ${v0}/${tgt} · ${FLUIDS[f1]?.formula || f1} ${v1}/${tgt}${goal.unit || ''}`
  }
  if (
    goal.kind === 'steady_power' ||
    goal.kind === 'steady_turbine' ||
    goal.kind === 'steady_press' ||
    goal.kind === 'steady_cell'
  ) {
    return `${Math.min(tgt, Math.floor(val + 1e-6))}/${tgt}s`
  }
  if (goal.kind === 'fluid') {
    return `${Math.min(tgt, Math.round(val))}/${tgt}${goal.unit || 'SL'}`
  }
  return `${Math.min(tgt, Math.floor(val))}/${tgt}`
}

export function getStageSummary(game: GameState) {
  const st = getCurrentStageSpec(game)
  const required = st.goals.find((g) => g.id === st.requiredGoal)
  const fraction = (g: Goal) => Math.min(1, getGoalProgressValue(game, g) / g.target)
  const choices = st.goals.filter((g) => g !== required).sort((a, b) => fraction(b) - fraction(a))
  const counted = required ? [required, ...choices.slice(0, st.reqCount - 1)] : choices.slice(0, st.reqCount)
  const doneCount = counted.filter((g) => isGoalComplete(game, g)).length
  const focusGoal = counted.find((g) => !isGoalComplete(game, g)) ?? requiredAt(counted, 0)
  const pct = Math.min(
    doneCount === st.reqCount ? 100 : 99,
    Math.round((100 * counted.reduce((sum, g) => sum + fraction(g), 0)) / st.reqCount),
  )
  return { stage: st, doneCount, pct, focusGoal }
}

function advanceStageIfComplete(game: GameState) {
  const { stage: st, doneCount } = getStageSummary(game)
  if (doneCount >= st.reqCount) {
    if (st.isEndless) {
      const reward = st.reward
      game.economy.coins += reward
      game.emit({ type: 'order' })
      game.emit({
        type: 'toast',
        message: `合同完成「${requiredAt(st.goals, 0).label}」！奖励 +$${reward}`,
      })
      const used = new Set(game.progress.freeContracts.map((c) => c.label))
      game.progress.freeContracts[game.progress.selectedContractIdx] = pickContractTemplate(game, used)
      game.progress.stageProg = {}
      game.emit({ type: 'save' })
      game.emit({ type: 'hud' })
      game.emit({ type: 'goals' })
      return true
    }
    const reward = Math.round(st.reward * (hasPerk(game, 'trade_protocol') ? 1.35 : 1.0))
    game.economy.coins += reward
    game.emit({ type: 'order' })
    game.emit({ type: 'toast', message: `阶段 ${st.num}「${st.title}」完成！奖励 +$${reward}` })
    const completedStageNum = st.num
    game.progress.stageIndex += 1
    game.progress.stageProg = {}
    game.progress.orderIndex = Math.max(game.progress.orderIndex, game.progress.stageIndex)
    if (game.progress.stageIndex >= MAIN_STAGES.length) {
      ensureFreeContracts(game)
    }
    const choices = rollPerkChoices(game)
    game.emit({ type: 'save' })
    game.emit({ type: 'hud' })
    if (choices.length > 0) {
      game.progress.pendingPerkChoices = choices
      game.emit({ type: 'perk', choices, stage: completedStageNum })
    }
    game.emit({ type: 'goals' })
    return true
  }
  return false
}

export function recordStageSolidDelivery(game: GameState, itemType: string, mat: Material | null = null) {
  const st = getCurrentStageSpec(game)
  let changed = false
  const entityObj = { type: itemType, mat }
  for (const g of st.goals) {
    if (isGoalComplete(game, g)) continue
    if (g.kind === 'delivery_rate' && g.item === itemType) {
      countDelivery(game, g)
      return true
    }
    if (g.kind === 'solid' && g.item === itemType) {
      game.progress.stageProg[g.id] = Math.min(g.target, (game.progress.stageProg[g.id] || 0) + 1)
      changed = true
      break
    } else if (
      g.kind === 'entity_match' &&
      (!g.castOnly || (mat?.comp && mat.origin !== 'machined')) &&
      matchEntityPredicate(entityObj, g)
    ) {
      game.progress.stageProg[g.id] = Math.min(g.target, (game.progress.stageProg[g.id] || 0) + 1)
      changed = true
      break
    }
  }
  if (changed) advanceStageIfComplete(game)
  return changed
}

export function deliverFluidToHub(
  game: GameState,
  srcMap: Amounts,
  totalSend: number,
  tx: number,
  ty: number,
  direct = true,
) {
  if (!srcMap || totalSend <= 1e-5) return 0
  const srcTot = getFluidTotal(srcMap)
  if (srcTot <= 1e-6) return 0
  const actual = Math.min(srcTot, totalSend)
  const frac = actual / srcTot
  let coinGain = 0
  let primaryCol = '#38bdf8'
  let maxAmt = 0
  const st = getCurrentStageSpec(game)
  let goalChanged = false

  for (const [fk, fv] of Object.entries(srcMap)) {
    const amt = fv * frac
    if (amt <= 0 || !FLUIDS[fk]) continue
    game.economy.deliveredFluids[fk] = (game.economy.deliveredFluids[fk] || 0) + amt
    if (amt > maxAmt) {
      maxAmt = amt
      primaryCol = FLUIDS[fk].color || '#38bdf8'
    }
    const rate = FLUID_HUB_VALUE[fk] || 4
    const fMult = FLUIDS[fk].kind === 'gas' && hasPerk(game, 'trade_protocol') ? 1.35 : 1.0
    coinGain += (FLUIDS[fk].kind === 'gas' ? (amt / 1000) * rate : (amt / 10) * rate) * fMult

    for (const g of st.goals) {
      if (isGoalComplete(game, g)) continue
      if (direct && g.kind === 'fluid' && g.fluid === fk) {
        game.progress.stageProg[g.id] = Math.min(g.target, (game.progress.stageProg[g.id] || 0) + amt)
        goalChanged = true
      } else if (g.kind === 'fluid_pair' && g.fluids.includes(fk)) {
        const pk = g.id + '_' + fk
        game.progress.stageProg[pk] = Math.min(g.target, (game.progress.stageProg[pk] || 0) + amt)
        goalChanged = true
      }
    }
  }

  game.economy.hubFluidCoinFrac += coinGain
  if (game.economy.hubFluidCoinFrac >= 1) {
    const whole = Math.floor(game.economy.hubFluidCoinFrac)
    game.economy.hubFluidCoinFrac -= whole
    game.economy.coins += whole
    game.emit({ type: 'income', amount: whole })
    game.emit({ type: 'float', x: tx + 0.5, y: ty + 0.35, text: `+$${whole}`, color: primaryCol })
    game.emit({ type: 'spark', x: tx + 0.5, y: ty + 0.5, color: primaryCol })
  }
  if (goalChanged) {
    if (!advanceStageIfComplete(game)) game.emit({ type: 'hud' })
  }
  return actual
}

export function tickStageSteadyGoals(game: GameState, dt: number) {
  const st = getCurrentStageSpec(game)
  const power = getMissionPower(game)
  let maxChamberBar = 0
  if (st.goals.some((g) => g.kind === 'steady_press' && !isGoalComplete(game, g))) {
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const b = getBuildingAt(game, x, y)
        if (b && isChamber(b)) {
          if ((b.chamberPress || 0) > maxChamberBar) maxChamberBar = b.chamberPress || 0
        }
      }
    }
  }
  let changed = false
  for (const g of st.goals) {
    if (isGoalComplete(game, g)) continue
    if (g.kind === 'delivery_rate') {
      if (tickRate(game, g, dt)) changed = true
      continue
    }
    let met: boolean
    if (g.kind === 'steady_power')
      met = power.supply + 1e-9 >= g.threshold && power.load + 1e-9 >= (g.minLoad ?? 0)
    else if (g.kind === 'steady_turbine') met = power.turbine + 1e-9 >= g.threshold
    else if (g.kind === 'steady_cell') met = power.cell + 1e-9 >= g.threshold
    else if (g.kind === 'steady_press') met = maxChamberBar >= g.threshold
    else continue

    const cur = game.progress.stageProg[g.id] || 0
    const next = met ? Math.min(g.target, cur + dt) : 0
    if (Math.abs(next - cur) > 1e-5) {
      game.progress.stageProg[g.id] = next
      changed = true
    }
  }
  if (changed) advanceStageIfComplete(game)
}
