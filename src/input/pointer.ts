import { modeFor, review, toggleMode, refreshReview } from '@/ui/routes'
import { inspectLevel, placementView, visibleMachine } from '@/ui/space/target'
import { cellId } from '@/world/space/geometry'
import { grabCut, rotateCut } from '@/ui/space/section'
import { selection } from '@/ui/selection'
import { cancelEdit, focusSpace, hoverSurface } from '@/ui/space/workshop'
import { beginSelection, updateSelection, finishSelection } from '@/ui/space/gestures'
import { workshop, closeWorkshop } from '@/ui/space/state'
import { editing } from '@/ui/space/editor'
import { game } from '@/app/session'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { isBelt } from '@/buildings/guards'
import { isBeltType, isDragPipeTool } from '@/buildings/kinds'
import { turnBuilding } from '@/world/space/reconfigure'
import type { Position } from '@/core/types/building'
import { saveGame } from '@/persistence/local'
import { cam, clampCamera, updateZoomLabel, zoomAround } from '@/rendering/camera'
import { canvas } from '@/rendering/surface'
import { clearBoxSelection, updateBatchDemolishBar } from '@/ui/batch'
import { openHubStatsModal } from '@/ui/dialogs/hub'
import { element } from '@/ui/dom'
import { showToast, updateHUD } from '@/ui/hud'
import { updateInspector } from '@/ui/inspector/inspector'
import { ui } from '@/ui/state'
import { updateCanvasCursor } from '@/ui/toolbar'
import { RoutePlan } from '@/world/plan'
import { getBuildingAt, getOre, inBounds, isHub } from '@/world/grid'
import {
  demolishAt,
  evaluatePlacement,
  hasHoverPreview,
  isPlaceableBuildingTool,
  placeAt,
} from '@/world/placement'
import { demolitionFace } from '@/world/space/surface'

let middlePan = false
let undoTimer: number | undefined
function finishRoute(route: RoutePlan) {
  const reason = route.reason(game)
  if (reason) return showToast(reason)
  const undo = route.commitWithUndo(game)
  if (!undo) {
    if (route.order) {
      showToast('现场已变化，请核对新预览')
      review(route)
    }
    return
  }
  review(null)
  const button = element('undoRoute')
  button.hidden = false
  const dismiss = () => {
    button.hidden = true
    button.onclick = null
  }
  button.onclick = () => {
    dismiss()
    showToast(undo() ? '已撤销铺设' : '线路已投入使用，无法撤销')
  }
  clearTimeout(undoTimer)
  undoTimer = window.setTimeout(dismiss, 6000)
}
const activePointers = new Map<number, Position>()

// ===== Pointer Input (Touch + Mouse + Pan/Pinch Zoom) =====
export function getTileFromEvent(e: PointerEvent) {
  const rect = canvas.getBoundingClientRect()
  const worldX = (e.clientX - rect.left - cam.x) / cam.zoom
  const worldY = (e.clientY - rect.top - cam.y) / cam.zoom
  const x = Math.floor(worldX / ui.tileSize)
  const y = Math.floor(worldY / ui.tileSize)
  return inBounds(x, y) ? { x, y } : null
}

function endPointer(e: PointerEvent) {
  activePointers.delete(e.pointerId)
  if (activePointers.size < 2) {
    ui.pinchWorldCenter = null
  }

  if (!ui.isPointerDown || e.pointerId !== ui.pointerId) return
  ui.isPointerDown = false
  const tile = getTileFromEvent(e) || ui.lastDragTile

  if (ui.longPressTimer) {
    clearTimeout(ui.longPressTimer)
    ui.longPressTimer = null
  }
  ui.longPressTile = null

  if (rotateCut(e.type === 'pointercancel' ? null : tile, true)) return
  if (e.type === 'pointercancel' || middlePan) {
    if (editing() && !middlePan) finishSelection()
    ui.buildPreview = null
    ui.route = null
    ui.pointerId = null
    ui.lastDragTile = null
    if (ui.boxSelecting) clearBoxSelection()
    return
  }
  if (editing() && ui.downTile && tile) {
    finishSelection(tile, e)
  } else if (ui.route) {
    const route = ui.route
    ui.route = null
    ui.buildPreview = null
    if (route.needsConfirmation) review(route)
    else finishRoute(route)
  } else if (ui.activeTool === 'pan') {
    if (!ui.dragMoved && tile) {
      if (selection) selection.pick?.(tile, e)
      else if (workshop.open && workshop.page === 'section') focusSpace(tile, e)
      else if (ui.airView) {
        ui.airView.pinned = { x: tile.x, y: tile.y }
        sfxRotate()
      } else if (isHub(game, tile.x, tile.y)) {
        if (workshop.open) closeWorkshop()
        ui.selectedCell = null
        ui.selectedTerrain = null
        updateInspector()
        sfxRotate()
        openHubStatsModal()
      } else if (visibleMachine(tile.x, tile.y)) {
        inspectLevel(visibleMachine(tile.x, tile.y)!.world.level)
        if (workshop.open) closeWorkshop()
        ui.selectedTerrain = null
        ui.selectedCell = { x: tile.x, y: tile.y }
        sfxRotate()
        updateInspector()
      } else if (!getOre(game, tile.x, tile.y) && !ui.showThermalOverlay && !ui.showPowerOverlay) {
        focusSpace(tile, e)
      } else {
        if (workshop.open) closeWorkshop()
        ui.selectedCell = null
        ui.selectedTerrain = { x: tile.x, y: tile.y }
        sfxRotate()
        updateInspector()
      }
    }
  } else if (ui.activeTool === 'demolish') {
    if (ui.boxSelecting && ui.boxSelection) {
      ui.boxSelecting = false
      updateBatchDemolishBar()
    } else if (!ui.dragMoved && tile) {
      const { x, y } = tile
      const rect = canvas.getBoundingClientRect()
      const size = cam.zoom * ui.tileSize
      const single = demolitionFace(
        game.world,
        x,
        y,
        (e.clientX - rect.left - cam.x) / size - x,
        (e.clientY - rect.top - cam.y) / size - y,
        e.pointerType !== 'mouse',
        workshop.reveal,
        workshop.follow,
      )
      if (!single && game.world.space.posts.has(cellId(x, y, game.world.level))) {
        ui.boxSelection = { x1: x, y1: y, x2: x, y2: y }
        updateBatchDemolishBar()
      } else if (single) {
        ui.boxSelection = { x1: x, y1: y, x2: x, y2: y, single }
        updateBatchDemolishBar()
      } else if (visibleMachine(x, y)) {
        demolishAt(visibleMachine(x, y)!, x, y)
        updateInspector()
      } else showToast('点墙边或板面，也可拖动框选本层')
    }
  } else if (isPlaceableBuildingTool(ui.activeTool)) {
    const target = tile || ui.buildPreview
    if (target) {
      const view = placementView(target.x, target.y, ui.activeTool)
      const ev = evaluatePlacement(view, target.x, target.y, ui.activeTool)
      if (ev.ok) {
        const placed = placeAt(view, target.x, target.y, ui.activeTool, game.runtime.placeDir, false)
        if (placed && ui.activeTool === 'assembler') {
          inspectLevel(view.world.level)
          ui.selectedCell = { x: target.x, y: target.y }
          updateInspector()
        }
      } else if (!ui.dragMoved && visibleMachine(target.x, target.y)) {
        inspectLevel(visibleMachine(target.x, target.y)!.world.level)
        // Quick tap on an existing machine opens its inspector
        ui.selectedTerrain = null
        ui.selectedCell = { x: target.x, y: target.y }
        sfxRotate()
        updateInspector()
      } else if (!ui.dragMoved && isHub(game, target.x, target.y)) {
        if (workshop.open) closeWorkshop()
        ui.selectedCell = null
        ui.selectedTerrain = null
        updateInspector()
        sfxRotate()
        openHubStatsModal()
      } else {
        showToast(ev.reason)
      }
    }
    ui.buildPreview = null
  } else if (!ui.dragMoved && tile) {
    handleSingleTap(tile.x, tile.y)
  }

  ui.lastDragTile = null
  ui.route = null
  ui.pointerId = null
}

function handleSingleTap(x: number, y: number) {
  if (!hasHoverPreview(ui.activeTool)) return
  if (isHub(game, x, y)) {
    ui.selectedCell = null
    ui.selectedTerrain = null
    updateInspector()
    sfxRotate()
    openHubStatsModal()
    return
  }

  const view = visibleMachine(x, y) ?? placementView(x, y, ui.activeTool)
  const existing = getBuildingAt(view, x, y)
  if (existing) {
    if (isBelt(existing) && ui.activeTool === existing.type) {
      if (!turnBuilding(view, existing)) return
      game.runtime.placeDir = existing.dir
      ui.selectedCell = null
      sfxRotate()
      saveGame(game)
      updateHUD()
      updateInspector()
    } else if (isBelt(existing) && isBeltType(ui.activeTool) && ui.activeTool !== existing.type) {
      placeAt(view, x, y, ui.activeTool, existing.dir, false)
      ui.selectedCell = null
      updateInspector()
    } else {
      inspectLevel(view.world.level)
      ui.selectedCell = { x, y }
      sfxRotate()
      updateInspector()
    }
    return
  }

  if ((isDragPipeTool(ui.activeTool) || isBeltType(ui.activeTool)) && modeFor(ui.activeTool) === 'bed') {
    const plan = new RoutePlan(game, ui.activeTool, 'bed', workshop.follow)
    plan.add({ x, y }, { x, y })
    if (plan.needsConfirmation) {
      review(plan)
      return
    }
  }
  // Empty tile -> place active tool
  ui.selectedCell = null
  updateInspector()
  const placed = placeAt(view, x, y, ui.activeTool, game.runtime.placeDir, false)
  if (placed && ui.activeTool === 'assembler') {
    ui.selectedCell = { x, y }
    updateInspector()
  }
}
export function bindInputPointer() {
  element('routeCancel').onclick = () => review(null)
  element('routeConfirm').onclick = () => {
    if (ui.pendingRoute) finishRoute(ui.pendingRoute)
  }
  const button = element('routeMode', 'button')
  let press = 0,
    held = false
  button.onpointerdown = () => {
    held = false
    press = window.setTimeout(() => {
      held = true
      showToast(button.title)
    }, 520)
  }
  button.onpointerup = button.onpointercancel = button.onpointerleave = () => clearTimeout(press)
  button.onclick = () => {
    if (!held) toggleMode()
    held = false
  }
  window.addEventListener('resize', () => {
    if (ui.pendingRoute) requestAnimationFrame(refreshReview)
  })
  // The canvas owns pan, pinch and drag via pointer events. Cancel the
  // native fling here only, or Chrome may suppress the next toolbar tap.
  canvas.addEventListener(
    'touchstart',
    (e) => {
      if (e.cancelable) e.preventDefault()
    },
    { passive: false },
  )
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 2 || (editing() && !element('catalog').hidden)) return
    ensureAudio()
    element('undoRoute').hidden = true
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {
      /* Some mobile browsers disable pointer capture or vibration. */
    }

    if (activePointers.size === 2) {
      if (editing()) finishSelection()
      rotateCut(null, true)
      ui.route = null
      ui.isPointerDown = false
      ui.pointerId = null
      ui.buildPreview = null
      if (ui.longPressTimer) {
        clearTimeout(ui.longPressTimer)
        ui.longPressTimer = null
      }
      ui.longPressTile = null
      if (ui.boxSelecting) clearBoxSelection()

      const [p0, p1] = activePointers.values()
      if (!p0 || !p1) return
      ui.pinchStartDist = Math.hypot(p1.x - p0.x, p1.y - p0.y)
      ui.pinchStartZoom = cam.zoom
      const rect = canvas.getBoundingClientRect()
      const midX = (p0.x + p1.x) / 2 - rect.left
      const midY = (p0.y + p1.y) / 2 - rect.top
      ui.pinchWorldCenter = {
        wx: (midX - cam.x) / cam.zoom,
        wy: (midY - cam.y) / cam.zoom,
      }
      return
    }

    if (activePointers.size > 2 || ui.isPointerDown) return

    middlePan = e.button === 1 || !!ui.pendingRoute
    ui.isPointerDown = true
    ui.pointerId = e.pointerId
    ui.dragMoved = false
    ui.downClientX = e.clientX
    ui.downClientY = e.clientY
    ui.panLastX = e.clientX
    ui.panLastY = e.clientY

    const tile = getTileFromEvent(e)
    ui.lastDragTile = tile
    ui.downTile = tile
    ui.route = null

    if (selection) return
    if (!middlePan && grabCut(tile)) return
    if (editing() && tile && !middlePan) {
      beginSelection(e, tile)
      return
    }
    if (isPlaceableBuildingTool(ui.activeTool) && tile) {
      ui.buildPreview = { x: tile.x, y: tile.y }
    }

    if (!middlePan && ui.activeTool === 'demolish' && tile) {
      if (ui.boxSelection && !ui.boxSelecting) {
        // Dismiss the preview without applying the same tap to a different
        // tile after the camera returns to its original position.
        clearBoxSelection()
        ui.isPointerDown = false
        ui.pointerId = null
        return
      }
      if (e.pointerType !== 'mouse') {
        ui.longPressTile = tile
        ui.longPressStartTs = performance.now()
        if (ui.longPressTimer) clearTimeout(ui.longPressTimer)
        ui.longPressTimer = window.setTimeout(() => {
          if (!ui.isPointerDown || ui.activeTool !== 'demolish') return
          ui.boxSelecting = true
          ui.boxSelection = { x1: tile.x, y1: tile.y, x2: tile.x, y2: tile.y }
          try {
            if (navigator.vibrate) navigator.vibrate(15)
          } catch {
            /* Some mobile browsers disable pointer capture or vibration. */
          }
          sfxRotate()
          showToast(workshop.follow ? '拖动框选可见设施' : '拖动框选本层建筑和板件')
        }, 320)
      }
    }
  })

  canvas.addEventListener('pointermove', (e) => {
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }

    if (activePointers.size === 2 && ui.pinchWorldCenter) {
      const [p0, p1] = activePointers.values()
      if (!p0 || !p1) return
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y)
      if (ui.pinchStartDist > 10) {
        cam.zoom = Math.max(
          cam.minZoom,
          Math.min(cam.maxZoom, ui.pinchStartZoom * (dist / ui.pinchStartDist)),
        )
        const rect = canvas.getBoundingClientRect()
        const midX = (p0.x + p1.x) / 2 - rect.left
        const midY = (p0.y + p1.y) / 2 - rect.top
        cam.x = midX - ui.pinchWorldCenter.wx * cam.zoom
        cam.y = midY - ui.pinchWorldCenter.wy * cam.zoom
        clampCamera()
        updateZoomLabel()
      }
      return
    }

    const hoverTile = getTileFromEvent(e)
    ui.hoverTile = hoverTile
    hoverSurface(hoverTile, e)
    updateCanvasCursor(hoverTile)

    // Desktop mouse hover preview (without holding mouse button) for belts, pipes, and all buildings
    if (
      !ui.isPointerDown &&
      e.pointerType === 'mouse' &&
      !ui.selectedCell &&
      hasHoverPreview(ui.activeTool)
    ) {
      ui.buildPreview = hoverTile ? { x: hoverTile.x, y: hoverTile.y } : null
      return
    }

    if (!ui.isPointerDown || e.pointerId !== ui.pointerId) return

    if (rotateCut(hoverTile)) return
    if (editing() && !middlePan && ui.downTile) {
      if (
        hoverTile &&
        (workshop.tool === 'wall' || hoverTile.x !== ui.lastDragTile?.x || hoverTile.y !== ui.lastDragTile?.y)
      ) {
        ui.lastDragTile = hoverTile
        updateSelection(hoverTile, e)
      }
      return
    }
    if (ui.activeTool === 'pan' || middlePan) {
      const dx = e.clientX - ui.panLastX
      const dy = e.clientY - ui.panLastY
      if (!ui.dragMoved && Math.hypot(e.clientX - ui.downClientX, e.clientY - ui.downClientY) > 6) {
        ui.dragMoved = true
      }
      if (ui.dragMoved) {
        cam.x += dx
        cam.y += dy
        clampCamera()
        canvas.style.cursor = 'grabbing'
      }
      ui.panLastX = e.clientX
      ui.panLastY = e.clientY
      return
    }

    const tile = getTileFromEvent(e)
    if (isPlaceableBuildingTool(ui.activeTool)) {
      ui.buildPreview = tile ? { x: tile.x, y: tile.y } : null
      if (tile && ui.lastDragTile && (tile.x !== ui.lastDragTile.x || tile.y !== ui.lastDragTile.y)) {
        ui.dragMoved = true
        ui.lastDragTile = tile
      }
      return
    }

    if (!tile || !ui.lastDragTile) return

    if (ui.activeTool === 'demolish') {
      if (ui.boxSelecting && ui.boxSelection) {
        ui.dragMoved = true
        ui.boxSelection.x2 = tile.x
        ui.boxSelection.y2 = tile.y
        ui.lastDragTile = tile
        return
      }
      const moveDist = Math.hypot(e.clientX - ui.downClientX, e.clientY - ui.downClientY)
      if (moveDist > (e.pointerType === 'mouse' ? 6 : 12)) {
        if (ui.longPressTimer) clearTimeout(ui.longPressTimer)
        ui.longPressTimer = null
        ui.longPressTile = null
        const start = ui.downTile || ui.lastDragTile
        ui.boxSelecting = true
        ui.boxSelection = { x1: start.x, y1: start.y, x2: tile.x, y2: tile.y }
        ui.dragMoved = true
        ui.lastDragTile = tile
      }
      return
    }

    if (tile.x === ui.lastDragTile.x && tile.y === ui.lastDragTile.y) return
    ui.dragMoved = true

    if (isDragPipeTool(ui.activeTool) || isBeltType(ui.activeTool)) {
      ui.route ??= new RoutePlan(game, ui.activeTool, modeFor(ui.activeTool), workshop.follow)
      ui.route.add(ui.lastDragTile, tile)
      ui.buildPreview = null
      ui.selectedCell = null
      updateInspector()
      ui.lastDragTile = tile
    }
  })

  canvas.addEventListener('pointerup', endPointer)

  canvas.addEventListener('pointercancel', endPointer)
  window.addEventListener('blur', () => {
    activePointers.clear()
    ui.pinchWorldCenter = null
    if (editing()) {
      finishSelection()
      if (workshop.preview || workshop.sheet) cancelEdit()
    }
  })

  canvas.addEventListener('pointerleave', (e) => {
    ui.hoverTile = null
    workshop.hover = null
    if (e.pointerType === 'mouse' && !ui.isPointerDown) {
      ui.buildPreview = null
    }
  })

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.12 : 0.89
      zoomAround(factor, e.clientX, e.clientY)
    },
    { passive: false },
  )
}
