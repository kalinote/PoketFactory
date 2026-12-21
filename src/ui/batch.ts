import { game } from '@/app/session'
import { COSTS } from '@/data/buildings'
import { element } from '@/ui/dom'
import { showToast } from '@/ui/hud'
import { ui } from '@/ui/state'
import { demolishBox, getBuildingsInBox } from '@/world/selection'

export function clearBoxSelection() {
  ui.boxSelecting = false
  ui.boxSelection = null
  ui.longPressTile = null
  if (ui.longPressTimer) {
    clearTimeout(ui.longPressTimer)
    ui.longPressTimer = null
  }
  const bar = element('batchDemolishBar')
  if (bar) bar.classList.remove('show')
}

export function updateBatchDemolishBar() {
  const bar = element('batchDemolishBar')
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
  element('batchInfo').textContent = game.runtime.creativeMode
    ? `已选 ${items.length} 座 · 创造模式免费拆除`
    : `已选 ${items.length} 座 · 退还 +$${totalRefund}`
  element('btnConfirmBatchDemolish', 'button').textContent = `批量拆除 (${items.length})`
  bar.classList.add('show')
}

export function executeBatchDemolish() {
  if (!ui.boxSelection) return false
  const result = demolishBox(game, ui.boxSelection)
  clearBoxSelection()
  if (!result) return false
  const { count, totalRefund } = result
  ui.selectedCell = null
  showToast(
    game.runtime.creativeMode
      ? `🗑️ 已批量拆除 ${count} 座建筑`
      : `🗑️ 已批量拆除 ${count} 座建筑，退还 +$${totalRefund}`,
  )
  return true
}
