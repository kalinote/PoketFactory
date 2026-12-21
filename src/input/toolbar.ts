import { ensureAudio, sfxRotate } from '@/audio/effects'
import { MENU_CATEGORIES } from '@/data/tools'
import { executeBatchDemolish } from '@/ui/batch'
import { updateInspector } from '@/ui/inspector/inspector'
import { ui } from '@/ui/state'

import { selectTool, syncMenuUI } from '@/ui/toolbar'
// Helper: trigger Level 1 bottom dock category by index/name (matching exact left-to-right order)
export function openPrimaryMenuCat(cat: string, click = false) {
  ensureAudio()
  if (cat === 'pan') {
    selectTool('pan')
    sfxRotate()
    return
  }
  if (cat === 'demolish') {
    if (click && ui.activeTool === 'demolish' && ui.boxSelection && !ui.boxSelecting) {
      if (executeBatchDemolish()) updateInspector()
      return
    }
    selectTool('demolish')
    updateInspector()
    sfxRotate()
    return
  }
  const items = MENU_CATEGORIES[cat]
  if (!items?.[0]) return
  const changed = ui.activeMenuCat !== cat
  ui.activeMenuCat = cat
  if ((click && changed) || !items.some((it) => it.tool === ui.activeTool)) {
    selectTool(items[0].tool)
  } else {
    syncMenuUI()
  }
  sfxRotate()
}
export function bindUiToolbar() {
  document.querySelectorAll<HTMLButtonElement>('#toolGrid .tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const category = btn.dataset.cat
      if (category) openPrimaryMenuCat(category, true)
    })
  })
}
