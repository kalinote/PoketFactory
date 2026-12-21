import { COSTS } from '@/data/buildings'
import { game } from '@/app/session'
import { getBuildingsInBox } from '@/world/selection'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { saveGame } from '@/persistence/local'
import { sfxDemolish } from '@/audio/effects'
import { showToast, updateHUD } from '@/ui/hud'
import { spawnFloatText, spawnSpark } from '@/rendering/particles'
import { ui } from '@/ui/state'
import { updateInspector } from '@/ui/inspector/inspector'

export function clearBoxSelection() {
  ui.boxSelecting = false
  ui.boxSelection = null
  ui.longPressTile = null
  if (ui.longPressTimer) {
    clearTimeout(ui.longPressTimer)
    ui.longPressTimer = null
  }
  const bar = document.getElementById('batchDemolishBar')
  if (bar) bar.classList.remove('show')
}

export function updateBatchDemolishBar() {
  const bar = document.getElementById('batchDemolishBar')
  if (!bar) return
  if (!ui.boxSelection || ui.boxSelecting) {
    bar.classList.remove('show')
    return
  }
  const items = getBuildingsInBox(game, ui.boxSelection)
  if (items.length === 0) {
    clearBoxSelection()
    return
  }
  const totalRefund = game.runtime.creativeMode ? 0 : items.reduce((s, it) => s + (COSTS[it.b.type] || 0), 0)
  document.getElementById('batchInfo').textContent = game.runtime.creativeMode
    ? `已选 ${items.length} 座 · 创造模式免费拆除`
    : `已选 ${items.length} 座 · 退还 +$${totalRefund}`
  document.getElementById('btnConfirmBatchDemolish').textContent = `批量拆除 (${items.length})`
  bar.classList.add('show')
}

export function executeBatchDemolish() {
  if (!ui.boxSelection) return false
  const items = getBuildingsInBox(game, ui.boxSelection)
  if (items.length === 0) {
    clearBoxSelection()
    return false
  }
  let totalRefund = 0
  let sumX = 0,
    sumY = 0
  for (const { x, y, b } of items) {
    totalRefund += game.runtime.creativeMode ? 0 : COSTS[b.type] || 0
    game.world.grid[y][x] = null
    spawnSpark(x + 0.5, y + 0.5, '#f87171')
    sumX += x + 0.5
    sumY += y + 0.5
  }
  game.economy.coins += totalRefund
  ui.selectedCell = null
  spawnFloatText(
    sumX / items.length,
    sumY / items.length,
    game.runtime.creativeMode ? `拆除 ${items.length}` : `+$${totalRefund}`,
    '#34d399',
  )
  recomputePowerGrid(game)
  sfxDemolish()
  clearBoxSelection()
  saveGame(game)
  updateHUD()
  updateInspector()
  showToast(
    game.runtime.creativeMode
      ? `🗑️ 已批量拆除 ${items.length} 座建筑`
      : `🗑️ 已批量拆除 ${items.length} 座建筑，退还 +$${totalRefund}`,
  )
  return true
}
