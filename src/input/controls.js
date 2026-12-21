import { centerCamera, zoomAround } from '@/rendering/camera'
import { clearBoxSelection, executeBatchDemolish, updateBatchDemolishBar } from '@/ui/batch'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { game } from '@/app/session'
import { renderSubMenu } from '@/ui/toolbar'
import { render } from '@/rendering/renderer'
import { saveGame } from '@/persistence/local'
import { showToast, updateHUD } from '@/ui/hud'
import { ui } from '@/ui/state'
import { updateInspectorStatusOnly } from '@/ui/inspector/status'
import { updateInspector } from '@/ui/inspector/inspector'

const hubModal = document.getElementById('hubModal')
export function bindInputControls() {
  document.getElementById('btnConfirmBatchDemolish').addEventListener('click', () => {
    ensureAudio()
    executeBatchDemolish()
  })

  document.getElementById('btnCancelBatchDemolish').addEventListener('click', () => {
    clearBoxSelection()
  })

  document.getElementById('batchCancel').addEventListener('click', () => {
    clearBoxSelection()
  })

  document.getElementById('btnZoomIn').addEventListener('click', () => {
    ensureAudio()
    zoomAround(1.2)
  })

  document.getElementById('btnZoomOut').addEventListener('click', () => {
    ensureAudio()
    zoomAround(0.83)
  })

  document.getElementById('btnRecenter').addEventListener('click', () => {
    ensureAudio()
    centerCamera(1)
    sfxRotate()
  })

  document.getElementById('btnQuickRotate').addEventListener('click', () => {
    ensureAudio()
    game.runtime.placeDir = (game.runtime.placeDir + 1) % 4
    sfxRotate()
    updateHUD()
  })

  document.getElementById('inspClose').addEventListener('click', () => {
    ui.selectedCell = null
    ui.selectedTerrain = null
    updateInspector()
  })

  document.getElementById('closeHub').addEventListener('click', () => hubModal.classList.remove('show'))

  document.getElementById('closeHubFooter').addEventListener('click', () => hubModal.classList.remove('show'))

  hubModal.addEventListener('click', (e) => {
    if (e.target === hubModal) hubModal.classList.remove('show')
  })

  document.getElementById('btnPowerView').addEventListener('click', () => {
    ensureAudio()
    ui.showPowerOverlay = !ui.showPowerOverlay
    sfxRotate()
    updateHUD()
    render()
    showToast(ui.showPowerOverlay ? '⚡ 已开启全图电力视图' : '已关闭全图电力视图')
  })

  document.getElementById('btnThermalView').addEventListener('click', () => {
    ensureAudio()
    ui.showThermalOverlay = !ui.showThermalOverlay
    sfxRotate()
    updateHUD()
    render()
    showToast(ui.showThermalOverlay ? '🌡️ 已开启全图环境温度视图' : '已关闭环境温度视图')
  })

  document.getElementById('btnPause').addEventListener('click', () => {
    ensureAudio()
    game.runtime.paused = !game.runtime.paused
    updateHUD()
  })

  document.getElementById('btnSpeed').addEventListener('click', () => {
    ensureAudio()
    game.runtime.speedMult = game.runtime.speedMult === 1 ? 2 : 1
    updateHUD()
    updateInspectorStatusOnly()
  })

  document.getElementById('btnMute').addEventListener('click', () => {
    ui.muted = !ui.muted
    if (!ui.muted) ensureAudio()
    updateHUD()
  })

  document.getElementById('btnCreative').addEventListener('click', () => {
    ensureAudio()
    game.runtime.creativeMode = !game.runtime.creativeMode
    sfxRotate()
    saveGame(game)
    updateHUD()
    renderSubMenu(ui.activeMenuCat)
    updateBatchDemolishBar()
    showToast(
      game.runtime.creativeMode ? '♾️ 已开启创造模式：所有建筑免费建造' : '已关闭创造模式：恢复常规金币成本',
    )
  })
}
