import { rotate } from '@/core/directions'
import { switchLevel, workshop } from '@/ui/space/state'
import { game, command } from '@/app/session'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { saveGame } from '@/persistence/local'
import { centerCamera, zoomAround } from '@/rendering/camera'
import { render } from '@/rendering/renderer'
import { clearBoxSelection, executeBatchDemolish, updateBatchDemolishBar } from '@/ui/batch'
import { element } from '@/ui/dom'
import { showToast, updateHUD } from '@/ui/hud'
import { updateInspector } from '@/ui/inspector/inspector'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { ui } from '@/ui/state'
import { syncMenuUI, closeAirView } from '@/ui/toolbar'

const hubModal = element('hubModal')
export function bindInputControls() {
  element('btnConfirmBatchDemolish', 'button').addEventListener('click', () => {
    ensureAudio()
    if (executeBatchDemolish()) updateInspector()
  })

  element('btnCancelBatchDemolish', 'button').addEventListener('click', () => {
    clearBoxSelection()
  })

  element('batchGroups').addEventListener('change', updateBatchDemolishBar)

  element('btnZoomIn', 'button').addEventListener('click', () => {
    ensureAudio()
    zoomAround(1.2)
  })

  element('btnZoomOut', 'button').addEventListener('click', () => {
    ensureAudio()
    zoomAround(0.83)
  })

  element('btnRecenter', 'button').addEventListener('click', () => {
    ensureAudio()
    switchLevel(0, true)
    centerCamera(1)
    sfxRotate()
  })

  element('btnQuickRotate', 'button').addEventListener('click', () => {
    ensureAudio()
    game.runtime.placeDir = rotate(game.runtime.placeDir)
    sfxRotate()
    updateHUD()
  })

  element('inspClose', 'button').addEventListener('click', () => {
    ui.selectedCell = null
    ui.selectedTerrain = null
    updateInspector()
  })

  element('closeHub', 'button').addEventListener('click', () => hubModal.classList.remove('show'))

  element('closeHubFooter', 'button').addEventListener('click', () => hubModal.classList.remove('show'))

  hubModal.addEventListener('click', (e) => {
    if (e.target === hubModal) hubModal.classList.remove('show')
  })

  element('btnPowerView', 'button').addEventListener('click', () => {
    ensureAudio()
    closeAirView()
    ui.showPowerOverlay = !ui.showPowerOverlay
    sfxRotate()
    updateHUD()
    render()
    showToast(ui.showPowerOverlay ? '已开启全图电力视图' : '已关闭全图电力视图')
  })

  element('btnThermalView', 'button').addEventListener('click', () => {
    ensureAudio()
    closeAirView()
    ui.showThermalOverlay = !ui.showThermalOverlay
    sfxRotate()
    updateHUD()
    render()
    showToast(ui.showThermalOverlay ? '已开启全图环境温度视图' : '已关闭环境温度视图')
  })

  element('btnPause', 'button').addEventListener('click', () => {
    ensureAudio()
    if (ui.boxSelection) return showToast('请先确认或取消拆除')
    if (workshop.preview && workshop.held) {
      workshop.held.paused = !workshop.held.paused
      return showToast(workshop.held.paused ? '施工后保持暂停' : '施工后继续运行')
    }
    workshop.held = null
    workshop.undo = null
    game.runtime.paused = !game.runtime.paused
    // Pausing is a natural checkpoint, including continued river motion
    // after the last construction command.
    const persist = game.runtime.paused && !!game.world.space.hydrology
    if (!command('clock', persist) && persist) saveGame(game)
    updateHUD()
  })

  element('btnSpeed', 'button').addEventListener('click', () => {
    ensureAudio()
    if (ui.boxSelection) return showToast('请先确认或取消拆除')
    game.runtime.speedMult = game.runtime.speedMult === 1 ? 2 : 1
    command('clock')
    if (workshop.held) workshop.held.speed = game.runtime.speedMult
    updateHUD()
    updateInspectorStatusOnly()
  })

  element('btnMute', 'button').addEventListener('click', () => {
    ui.muted = !ui.muted
    if (!ui.muted) ensureAudio()
    updateHUD()
  })

  element('btnCreative', 'button').addEventListener('click', () => {
    ensureAudio()
    game.runtime.creativeMode = !game.runtime.creativeMode
    sfxRotate()
    saveGame(game)
    updateHUD()
    syncMenuUI()
    updateBatchDemolishBar()
    showToast(
      game.runtime.creativeMode ? '已开启创造模式：所有建筑免费建造' : '已关闭创造模式：恢复常规金币成本',
    )
  })
}
