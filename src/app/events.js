import { centerCamera } from '@/rendering/camera'
import { game } from '@/app/session'
import { openPerkChoiceModal } from '@/ui/dialogs/perks'
import { renderBuildingStatsChart } from '@/ui/inspector/chart'
import { renderGoalsTab } from '@/ui/guide/goals'
import { render } from '@/rendering/renderer'
import { saveGame } from '@/persistence/local'
import { sfxCoin, sfxDemolish, sfxOrder, sfxPlace } from '@/audio/effects'
import { showToast, updateHUD } from '@/ui/hud'
import { spawnFloatText, spawnSpark } from '@/rendering/particles'
import { ui } from '@/ui/state'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { updateInspector } from '@/ui/inspector/inspector'
import { updateTerrainInspectorStatusOnly } from '@/ui/inspector/terrain'

export function handleEvent(event) {
  switch (event.type) {
    case 'storage': {
      const notice = document.getElementById('storageNotice')
      notice.hidden = event.status === 'ready'
      if (!notice.hidden)
        notice.textContent =
          event.status === 'protected'
            ? '无法读取本地存档，已暂停自动保存。点击导出当前工厂'
            : '本地存储不可用或空间不足，进度未保存。点击导出备份'
      break
    }
    case 'save':
      saveGame(game)
      break
    case 'hud':
      updateHUD()
      break
    case 'tick':
      if (ui.selectedCell) updateInspectorStatusOnly()
      else if (ui.selectedTerrain) updateTerrainInspectorStatusOnly()
      break
    case 'telemetry':
      if (ui.selectedCell && ui.tankInspTab === 'stats') renderBuildingStatsChart(false)
      break
    case 'perk':
      openPerkChoiceModal(event.choices, event.stage)
      break
    case 'goals':
      if (document.getElementById('recipesModal')?.classList.contains('show')) renderGoalsTab()
      break
    case 'toast':
      showToast(event.message)
      break
    case 'coin':
      sfxCoin()
      break
    case 'order':
      sfxOrder()
      break
    case 'place':
      sfxPlace()
      break
    case 'demolish':
      sfxDemolish()
      break
    case 'spark':
      spawnSpark(event.x, event.y, event.color)
      break
    case 'float':
      spawnFloatText(event.x, event.y, event.text, event.color)
      break
    case 'income':
      ui.incomeLog.push({ time: performance.now(), amount: event.amount })
      break
    case 'terrain':
      ui.terrainCacheDirty = true
      break
    case 'removed':
      if (ui.selectedCell && ui.selectedCell.x === event.x && ui.selectedCell.y === event.y)
        ui.selectedCell = null
      break
    case 'reset-view':
      ui.selectedCell = null
      ui.selectedTerrain = null
      ui.incomeLog = []
      ui.particles = []
      break
    case 'restored':
      centerCamera(1)
      updateInspector()
      render()
      break
  }
}
