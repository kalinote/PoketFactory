import { frameStructures } from '@/ui/guidance'
import { endSelection } from '@/ui/selection'
import { resetWorkshop } from '@/ui/space/state'
import { renderHubStats } from '@/ui/dialogs/hub'
import { recordIncome } from '@/ui/income'
import { AREA } from '@/data/atmosphere'
import { game } from '@/app/session'
import { sfxProduction, sfxCoin, sfxDemolish, sfxOrder, sfxPlace } from '@/audio/effects'
import type { GameEvent } from '@/core/types/game'
import { saveGame } from '@/persistence/local'
import { centerCamera } from '@/rendering/camera'
import { spawnProduction, spawnFloatText, spawnSpark } from '@/rendering/particles'
import { render } from '@/rendering/renderer'
import { openPerkChoiceModal } from '@/ui/dialogs/perks'
import { element } from '@/ui/dom'
import { renderGoalProgress, renderGoalsTab } from '@/ui/guide/goals'
import { showToast, updateHUD } from '@/ui/hud'
import { renderBuildingStatsChart } from '@/ui/inspector/chart'
import { updateInspector } from '@/ui/inspector/inspector'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { updateTerrainInspectorStatusOnly } from '@/ui/inspector/terrain'
import { selectTool } from '@/ui/toolbar'
import { ui } from '@/ui/state'

export function handleEvent(event: GameEvent) {
  switch (event.type) {
    case 'reaction-upgrade': {
      const dialog = document.createElement('dialog')
      dialog.className = 'reaction-upgrade'
      const title = document.createElement('h3'),
        body = document.createElement('p'),
        close = document.createElement('button')
      title.textContent = '旧厂已暂停 · 空间反应更新'
      body.textContent =
        '以下位置已满足反应条件，继续运行后将共同分配原料和热量。' +
        (game.storage ? '已自动备份原存档。' : '') +
        '\n\n' +
        event.sites.join('\n')
      close.textContent = '查看工厂'
      close.onclick = () => dialog.close()
      dialog.onclose = () => dialog.remove()
      dialog.append(title, body, close)
      document.body.append(dialog)
      dialog.showModal()
      break
    }
    case 'storage': {
      const notice = element('storageNotice', 'button')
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
      if (element('hubModal').classList.contains('show')) renderHubStats()
      updateHUD()
      if (ui.activeGuideTab === 'goals' && element('recipesModal').classList.contains('show'))
        renderGoalProgress()
      if (ui.selectedCell && ui.inspectorTab === 'stats') renderBuildingStatsChart(false)
      break
    case 'perk':
      openPerkChoiceModal(event.choices, event.stage)
      break
    case 'goals':
      if (element('recipesModal')?.classList.contains('show')) renderGoalsTab()
      break
    case 'toast':
      showToast(event.message)
      break
    case 'produced':
      if (spawnProduction(event)) sfxProduction(event.station)
      break
    case 'coin':
      sfxCoin()
      break
    case 'order':
      sfxOrder()
      break
    case 'place':
      ui.targetTile = null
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
      recordIncome(ui.incomeLog, game.runtime.telemetrySec, event.amount)
      break
    case 'terrain':
      if (event.cells) {
        for (const cell of event.cells) ui.terrainCells.add(cell % AREA)
      } else ui.terrainCacheDirty = true
      break
    case 'removed':
      if (ui.selectedCell && ui.selectedCell.x === event.x && ui.selectedCell.y === event.y)
        ui.selectedCell = null
      break
    case 'reset-view':
      endSelection(false)
      resetWorkshop()
      selectTool('pan')
      ui.incomeLog = []
      ui.particles = []
      break
    case 'restored':
      if (!frameStructures()) centerCamera(1)
      updateInspector()
      render()
      break
  }
}
