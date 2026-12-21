import { canvas } from '@/rendering/surface'
import { clearBoxSelection } from '@/ui/batch'
import { demolishAt } from '@/world/placement'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { game } from '@/app/session'
import { getTileFromEvent } from '@/input/pointer'
import { inBounds, isHub } from '@/world/grid'
import { render } from '@/rendering/renderer'
import { selectTool } from '@/ui/toolbar'
import { ui } from '@/ui/state'
import { updateInspector } from '@/ui/inspector/inspector'

// Helper: PC right-click closes open inspector and/or cancels active tool back to 视角(pan)
export function handleRightClickCancel() {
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

function startRightDemolishAt(tx, ty) {
  cancelRightDemolish()
  if (ui.activeTool !== 'pan' || !inBounds(tx, ty) || isHub(game, tx, ty) || !game.world.grid[ty][tx]) return
  ensureAudio()
  ui.rightDemolishDuration = ui.rightDemolishDone ? 180 : 380
  ui.rightDemolishRingDelay = ui.rightDemolishDone ? 20 : 100
  ui.rightDemolishTile = { x: tx, y: ty }
  ui.rightDemolishStartTs = performance.now()
  ui.rightDemolishTimer = setTimeout(() => {
    if (!ui.rightDemolishTile) return
    const { x, y } = ui.rightDemolishTile
    cancelRightDemolish()
    if (
      ui.rightButtonDown &&
      ui.activeTool === 'pan' &&
      inBounds(x, y) &&
      !isHub(game, x, y) &&
      game.world.grid[y][x]
    ) {
      demolishAt(game, x, y)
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

  window.addEventListener('pointerdown', (e) => {
    if (e.button !== 2) return
    e.preventDefault()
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
        game.world.grid[tile.y][tile.x]
      ) {
        startRightDemolishAt(tile.x, tile.y)
        return
      }
    }
    handleRightClickCancel()
  })

  window.addEventListener('pointermove', (e) => {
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
      game.world.grid[tile.y][tile.x]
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
