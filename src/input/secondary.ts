import { element } from '@/ui/dom'
import { closeMenus } from '@/input/toolbar'
import { cancelSelection } from '@/ui/selection'
import { back } from '@/ui/space/workshop'
import { workshop } from '@/ui/space/state'
import { game } from '@/app/session'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { getTileFromEvent } from '@/input/pointer'
import { render } from '@/rendering/renderer'
import { canvas } from '@/rendering/surface'
import { clearBoxSelection } from '@/ui/batch'
import { updateInspector } from '@/ui/inspector/inspector'
import { ui } from '@/ui/state'
import { selectTool, closeAirView } from '@/ui/toolbar'
import { visibleMachine } from '@/ui/space/target'
import { inBounds, isHub } from '@/world/grid'
import { demolishAt } from '@/world/placement'

// Helper: PC right-click closes open inspector and/or cancels active tool back to 视角(pan)
export function handleRightClickCancel() {
  if (ui.airView) {
    closeAirView()
    return
  }
  let acted = false
  if (ui.selectedCell || ui.selectedTerrain) {
    ui.selectedCell = null
    ui.selectedTerrain = null
    updateInspector()
    acted = true
  }
  if (ui.boxSelection || ui.boxSelecting) {
    clearBoxSelection()
    acted = true
  }
  if (ui.activeTool !== 'pan') {
    selectTool('pan')
    acted = true
  }
  if (acted) {
    ensureAudio()
    sfxRotate()
    render()
  }
}

function cancelRightDemolish() {
  if (ui.rightDemolishTimer) {
    clearTimeout(ui.rightDemolishTimer)
    ui.rightDemolishTimer = null
  }
  ui.rightDemolishTile = null
}

function startRightDemolishAt(tx: number, ty: number) {
  cancelRightDemolish()
  if (
    ui.airView ||
    ui.activeTool !== 'pan' ||
    !inBounds(tx, ty) ||
    isHub(game, tx, ty) ||
    !visibleMachine(tx, ty)
  )
    return
  ensureAudio()
  ui.rightDemolishDuration = ui.rightDemolishDone ? 180 : 380
  ui.rightDemolishRingDelay = ui.rightDemolishDone ? 20 : 100
  ui.rightDemolishTile = { x: tx, y: ty }
  ui.rightDemolishStartTs = performance.now()
  ui.rightDemolishTimer = window.setTimeout(() => {
    if (!ui.rightDemolishTile) return
    const { x, y } = ui.rightDemolishTile
    cancelRightDemolish()
    if (
      ui.rightButtonDown &&
      ui.activeTool === 'pan' &&
      inBounds(x, y) &&
      !isHub(game, x, y) &&
      visibleMachine(x, y)
    ) {
      demolishAt(visibleMachine(x, y)!, x, y)
      updateInspector()
      render()
      ui.rightDemolishDone = true
    }
  }, ui.rightDemolishDuration)
}
export function bindInputSecondary() {
  // Suppress browser default right-click context menu & bind PC right-click cancel/close or continuous hold-to-demolish
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault()
  })

  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 2 || document.querySelector('dialog[open], .modal-backdrop.show')) return
      e.preventDefault()
      if (cancelSelection() || closeMenus()) return
      if (workshop.open || !element('zScale').hidden) {
        back()
        return
      }
      ui.rightDemolishDone = false
      cancelRightDemolish()

      // In 视角(pan) mode with no tool held, right-click holding on a building (or sweeping across buildings) demolishes them continuously
      if (ui.activeTool === 'pan' && e.target === canvas) {
        ui.rightButtonDown = true
        const tile = getTileFromEvent(e)
        if (
          tile &&
          inBounds(tile.x, tile.y) &&
          !isHub(game, tile.x, tile.y) &&
          visibleMachine(tile.x, tile.y)
        ) {
          startRightDemolishAt(tile.x, tile.y)
          return
        }
      }
      handleRightClickCancel()
    },
    true,
  ) // Route the topmost menu before the document's outside-click handlers.

  window.addEventListener('pointermove', (e) => {
    // Mouse chording sends a pointermove, not a second pointerdown.
    if (workshop.open && ui.isPointerDown && e.button === 2 && e.buttons & 2) {
      back()
      return
    }
    if (!ui.rightButtonDown || ui.activeTool !== 'pan') return
    const tile = getTileFromEvent(e)
    if (ui.rightDemolishTile) {
      if (!tile || tile.x !== ui.rightDemolishTile.x || tile.y !== ui.rightDemolishTile.y) {
        cancelRightDemolish()
      }
    }
    if (
      !ui.rightDemolishTile &&
      tile &&
      inBounds(tile.x, tile.y) &&
      !isHub(game, tile.x, tile.y) &&
      visibleMachine(tile.x, tile.y)
    ) {
      startRightDemolishAt(tile.x, tile.y)
    }
  })

  window.addEventListener('pointerup', (e) => {
    if (e.button !== 2) return
    const wasHolding = ui.rightButtonDown
    ui.rightButtonDown = false
    const wasCharging = !!ui.rightDemolishTimer
    cancelRightDemolish()
    if (wasHolding && wasCharging && !ui.rightDemolishDone) {
      handleRightClickCancel()
    }
  })

  window.addEventListener('pointercancel', () => {
    ui.rightButtonDown = false
    cancelRightDemolish()
  })

  window.addEventListener('blur', () => {
    ui.rightButtonDown = false
    cancelRightDemolish()
  })
}
