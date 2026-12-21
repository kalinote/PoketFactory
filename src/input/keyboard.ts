import { rotate } from '@/core/directions'
import { game } from '@/app/session'
import { sfxRotate } from '@/audio/effects'
import { handleRightClickCancel } from '@/input/secondary'
import { openPrimaryMenuCat } from '@/input/toolbar'
import { render } from '@/rendering/renderer'
import { updateHUD } from '@/ui/hud'
import { ui } from '@/ui/state'

export function bindInputKeyboard() {
  // Keyboard shortcuts for PC: 1-6 match Level 1 dock menus (视角/生产/制造/物流/电力/拆除), E/R rotate
  window.addEventListener('keydown', (e) => {
    const tag = e.target instanceof Element ? e.target.tagName : ''
    if (tag === 'INPUT' || tag === 'TEXTAREA') return

    if (e.key === 'p' || e.key === 'P') {
      ui.showPowerOverlay = !ui.showPowerOverlay
      sfxRotate()
      updateHUD()
      render()
    } else if (e.key === 'e' || e.key === 'E' || e.key === 'r' || e.key === 'R') {
      game.runtime.placeDir = rotate(game.runtime.placeDir)
      sfxRotate()
      updateHUD()
      render()
    } else if (e.key === 'Escape') {
      handleRightClickCancel()
    } else if (e.key === ' ') {
      e.preventDefault()
      game.runtime.paused = !game.runtime.paused
      updateHUD()
    } else if (e.key === '1' || e.key === 'v' || e.key === 'V') openPrimaryMenuCat('pan')
    else if (e.key === '2') openPrimaryMenuCat('prod')
    else if (e.key === '3') openPrimaryMenuCat('craft')
    else if (e.key === '4') openPrimaryMenuCat('logistics')
    else if (e.key === '5') openPrimaryMenuCat('power')
    else if (e.key === '6' || e.key === 'x' || e.key === 'X') openPrimaryMenuCat('demolish')
  })
}
