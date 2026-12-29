import { review } from '@/ui/routes'
import { cancelSelection, selection } from '@/ui/selection'
import { workshopKey } from '@/ui/space/workshop'
import { sfxRotate } from '@/audio/effects'
import { handleRightClickCancel } from '@/input/secondary'
import { openPrimaryMenuCat, closeMenus, copyBuilding } from '@/input/toolbar'
import { render } from '@/rendering/renderer'
import { updateHUD } from '@/ui/hud'
import { ui } from '@/ui/state'

export function bindInputKeyboard() {
  window.addEventListener('keydown', (e) => {
    if (selection && e.key === 'Escape') {
      e.preventDefault()
      cancelSelection()
      return
    }
    const tag = e.target instanceof Element ? e.target.tagName : ''
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

    if (document.querySelector('dialog[open], .modal-backdrop.show')) return
    if (e.key === 'Escape' && closeMenus()) return
    if (ui.pendingRoute && e.key === 'Escape') {
      review(null)
      return
    }
    if (ui.pendingRoute && e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault()
      document.getElementById('routeConfirm')?.click()
      return
    }
    if (selection && !['PageUp', 'PageDown', 'Home', ' '].includes(e.key)) return
    if (workshopKey(e)) return
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key.toLowerCase() === 'a') document.getElementById('btnAirView')?.click()
    else if (e.key.toLowerCase() === 'q') copyBuilding()
    else if (e.key === 'p' || e.key === 'P') {
      if (ui.airView) document.getElementById('airClose')?.click()
      ui.showPowerOverlay = !ui.showPowerOverlay
      sfxRotate()
      updateHUD()
      render()
    } else if (e.key === 'e' || e.key === 'E' || e.key === 'r' || e.key === 'R') {
      const turn = document.getElementById('btnQuickRotate')
      if (turn && !turn.hidden) {
        turn.click()
        render()
      }
    } else if (e.key === 'Escape') {
      handleRightClickCancel()
    } else if (e.key === ' ') {
      e.preventDefault()
      document.getElementById('btnPause')?.click()
    } else if (e.key === '1' || e.key === 'v' || e.key === 'V') openPrimaryMenuCat('pan')
    else if (e.key === '2') openPrimaryMenuCat('prod')
    else if (e.key === '3') openPrimaryMenuCat('craft')
    else if (e.key === '4') openPrimaryMenuCat('logistics')
    else if (e.key === '5') openPrimaryMenuCat('power')
    else if (e.key === '7') openPrimaryMenuCat('earth')
    else if (e.key === '8') openPrimaryMenuCat('build')
    else if (e.key === '6' || e.key === 'x' || e.key === 'X') openPrimaryMenuCat('demolish')
  })
}
