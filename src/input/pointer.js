import { DX, DY } from '@/data/balance'
import { cam, clampCamera, updateZoomLabel, zoomAround } from '@/rendering/camera'
import { canvas } from '@/rendering/surface'
import { clearBoxSelection, updateBatchDemolishBar } from '@/ui/batch'
import {
  demolishAt,
  evaluatePlacement,
  hasHoverPreview,
  isPlaceableBuildingTool,
  placeAt,
} from '@/world/placement'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { game } from '@/app/session'
import { getBuildingsInBox } from '@/world/selection'
import { getObstacle } from '@/world/grid'
import { getPressureTier } from '@/simulation/fluid/properties'
import { inBounds, isHub } from '@/world/grid'
import { isBeltType, isDragPipeTool, isPipeType } from '@/buildings/kinds'
import { openHubStatsModal } from '@/ui/dialogs/hub'
import { saveGame } from '@/persistence/local'
import { showToast, updateHUD } from '@/ui/hud'
import { ui } from '@/ui/state'
import { updateCanvasCursor } from '@/ui/toolbar'
import { updateInspector } from '@/ui/inspector/inspector'

const activePointers = new Map()

// ===== Pointer Input (Touch + Mouse + Pan/Pinch Zoom) =====
export function getTileFromEvent(e) {
  const rect = canvas.getBoundingClientRect()
  const worldX = (e.clientX - rect.left - cam.x) / cam.zoom
  const worldY = (e.clientY - rect.top - cam.y) / cam.zoom
  const x = Math.floor(worldX / ui.tileSize)
  const y = Math.floor(worldY / ui.tileSize)
  return inBounds(x, y) ? { x, y } : null
}

function dirBetween(a, b) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  if (Math.abs(dx) + Math.abs(dy) !== 1) return null
  if (dy === -1) return 0
  if (dx === 1) return 1
  if (dy === 1) return 2
  if (dx === -1) return 3
  return null
}

function endPointer(e) {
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

  if (ui.activeTool === 'pan') {
    if (!ui.dragMoved && tile) {
      if (isHub(game, tile.x, tile.y)) {
        ui.selectedCell = null
        ui.selectedTerrain = null
        updateInspector()
        sfxRotate()
        openHubStatsModal()
      } else if (game.world.grid[tile.y][tile.x]) {
        ui.selectedTerrain = null
        ui.selectedCell = { x: tile.x, y: tile.y }
        sfxRotate()
        updateInspector()
      } else {
        ui.selectedCell = null
        ui.selectedTerrain = { x: tile.x, y: tile.y }
        sfxRotate()
        updateInspector()
      }
    }
  } else if (ui.activeTool === 'demolish') {
    if (ui.boxSelecting && ui.boxSelection) {
      ui.boxSelecting = false
      const matched = getBuildingsInBox(game, ui.boxSelection)
      if (matched.length === 0) {
        clearBoxSelection()
        showToast('框选范围内没有可拆除的建筑')
      } else {
        updateBatchDemolishBar()
        showToast(`已选中 ${matched.length} 座建筑，点击「拆除」批量移除`)
      }
    } else if (!ui.dragMoved && tile) {
      demolishAt(game, tile.x, tile.y)
      updateInspector()
    }
  } else if (isPlaceableBuildingTool(ui.activeTool)) {
    const target = tile || ui.buildPreview
    const isCancel = e.type === 'pointercancel'
    if (!isCancel && target) {
      const ev = evaluatePlacement(game, target.x, target.y, ui.activeTool)
      if (ev.ok) {
        const placed = placeAt(game, target.x, target.y, ui.activeTool, game.runtime.placeDir, false)
        if (placed && ui.activeTool === 'assembler') {
          ui.selectedCell = { x: target.x, y: target.y }
          updateInspector()
        }
      } else if (!ui.dragMoved && game.world.grid[target.y][target.x]) {
        // Quick tap on an existing machine opens its inspector
        ui.selectedTerrain = null
        ui.selectedCell = { x: target.x, y: target.y }
        sfxRotate()
        updateInspector()
      } else if (!ui.dragMoved && isHub(game, target.x, target.y)) {
        ui.selectedCell = null
        ui.selectedTerrain = null
        updateInspector()
        sfxRotate()
        openHubStatsModal()
      } else {
        showToast(ev.reason)
      }
    }
    if (e.pointerType !== 'mouse') {
      ui.buildPreview = null
    }
  } else if (!ui.dragMoved && tile) {
    handleSingleTap(tile.x, tile.y)
  }

  ui.lastDragTile = null
  ui.pendingCrossTile = null
  ui.pointerId = null
}

function handleSingleTap(x, y) {
  if (isHub(game, x, y)) {
    ui.selectedCell = null
    ui.selectedTerrain = null
    updateInspector()
    sfxRotate()
    openHubStatsModal()
    return
  }

  const existing = game.world.grid[y][x]
  if (existing) {
    if (isBeltType(existing.type) && ui.activeTool === existing.type) {
      existing.dir = (existing.dir + 1) % 4
      game.runtime.placeDir = existing.dir
      ui.selectedCell = null
      sfxRotate()
      saveGame(game)
      updateHUD()
      updateInspector()
    } else if (isBeltType(existing.type) && isBeltType(ui.activeTool) && ui.activeTool !== existing.type) {
      placeAt(game, x, y, ui.activeTool, existing.dir, false)
      ui.selectedCell = null
      updateInspector()
    } else {
      ui.selectedCell = { x, y }
      sfxRotate()
      updateInspector()
    }
    return
  }

  // Empty tile -> place active tool
  ui.selectedCell = null
  updateInspector()
  const placed = placeAt(game, x, y, ui.activeTool, game.runtime.placeDir, false)
  if (placed && ui.activeTool === 'assembler') {
    ui.selectedCell = { x, y }
    updateInspector()
  }
}
export function bindInputPointer() {
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return
    ensureAudio()
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch (_) {}

    if (activePointers.size === 2) {
      ui.isPointerDown = false
      ui.pointerId = null
      ui.buildPreview = null
      if (ui.longPressTimer) {
        clearTimeout(ui.longPressTimer)
        ui.longPressTimer = null
      }
      ui.longPressTile = null
      ui.boxSelecting = false

      const pts = Array.from(activePointers.values())
      ui.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      ui.pinchStartZoom = cam.zoom
      const rect = canvas.getBoundingClientRect()
      const midX = (pts[0].x + pts[1].x) / 2 - rect.left
      const midY = (pts[0].y + pts[1].y) / 2 - rect.top
      ui.pinchWorldCenter = {
        wx: (midX - cam.x) / cam.zoom,
        wy: (midY - cam.y) / cam.zoom,
      }
      return
    }

    if (activePointers.size > 2 || ui.isPointerDown) return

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
    ui.pendingCrossTile = null

    if (isPlaceableBuildingTool(ui.activeTool) && tile) {
      ui.buildPreview = { x: tile.x, y: tile.y }
    }

    if (ui.activeTool === 'demolish' && tile) {
      if (ui.boxSelection && !ui.boxSelecting) {
        clearBoxSelection()
      }
      if (e.pointerType !== 'mouse') {
        ui.longPressTile = tile
        ui.longPressStartTs = performance.now()
        if (ui.longPressTimer) clearTimeout(ui.longPressTimer)
        ui.longPressTimer = setTimeout(() => {
          if (!ui.isPointerDown || ui.activeTool !== 'demolish') return
          ui.boxSelecting = true
          ui.boxSelection = { x1: tile.x, y1: tile.y, x2: tile.x, y2: tile.y }
          try {
            if (navigator.vibrate) navigator.vibrate(15)
          } catch (_) {}
          sfxRotate()
          showToast('拖拽框选要拆除的建筑')
        }, 320)
      }
    }
  })

  canvas.addEventListener('pointermove', (e) => {
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }

    if (activePointers.size === 2 && ui.pinchWorldCenter) {
      const pts = Array.from(activePointers.values())
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      if (ui.pinchStartDist > 10) {
        cam.zoom = Math.max(
          cam.minZoom,
          Math.min(cam.maxZoom, ui.pinchStartZoom * (dist / ui.pinchStartDist)),
        )
        const rect = canvas.getBoundingClientRect()
        const midX = (pts[0].x + pts[1].x) / 2 - rect.left
        const midY = (pts[0].y + pts[1].y) / 2 - rect.top
        cam.x = midX - ui.pinchWorldCenter.wx * cam.zoom
        cam.y = midY - ui.pinchWorldCenter.wy * cam.zoom
        clampCamera()
        updateZoomLabel()
      }
      return
    }

    const hoverTile = getTileFromEvent(e)
    updateCanvasCursor(hoverTile)

    // Desktop mouse hover preview (without holding mouse button) for belts, pipes, and all buildings
    if (!ui.isPointerDown && e.pointerType === 'mouse' && hasHoverPreview(ui.activeTool)) {
      ui.buildPreview = hoverTile ? { x: hoverTile.x, y: hoverTile.y } : null
      return
    }

    if (!ui.isPointerDown || e.pointerId !== ui.pointerId) return

    if (ui.activeTool === 'pan') {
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
      if (e.pointerType === 'mouse') {
        if (moveDist > 6) {
          const startT = ui.downTile || ui.lastDragTile
          ui.boxSelecting = true
          ui.boxSelection = { x1: startT.x, y1: startT.y, x2: tile.x, y2: tile.y }
          ui.dragMoved = true
          ui.lastDragTile = tile
        }
        return
      }
      if (moveDist > 12 && (tile.x !== ui.lastDragTile.x || tile.y !== ui.lastDragTile.y)) {
        if (ui.longPressTimer) {
          clearTimeout(ui.longPressTimer)
          ui.longPressTimer = null
          ui.longPressTile = null
        }
        ui.dragMoved = true
        demolishAt(game, ui.lastDragTile.x, ui.lastDragTile.y)
        demolishAt(game, tile.x, tile.y)
        ui.lastDragTile = tile
        updateInspector()
      }
      return
    }

    if (tile.x === ui.lastDragTile.x && tile.y === ui.lastDragTile.y) return
    ui.dragMoved = true

    if (isDragPipeTool(ui.activeTool)) {
      const isHeatDrag = ui.activeTool === 'heat_pipe'
      const placeDragPipe = (px, py) => {
        if (game.world.grid[py][px] || isHub(game, px, py) || getObstacle(game, px, py)) return false
        if (!placeAt(game, px, py, ui.activeTool, 0, true)) return false
        const pb = game.world.grid[py][px]
        if (pb) {
          // Scheme A: isolate new dragged pipe from pre-existing parallel pipes on all sides
          let mask = 0
          const myTier = getPressureTier(pb.type)
          for (let k = 0; k < 4; k++) {
            const nx = px + DX[k],
              ny = py + DY[k]
            const nb = inBounds(nx, ny) ? game.world.grid[ny][nx] : null
            if (isHeatDrag) {
              if (nb && nb.type === 'heat_pipe') mask |= 1 << k
            } else if (nb && isPipeType(nb.type) && getPressureTier(nb.type) === myTier) {
              mask |= 1 << k
            }
          }
          pb.closedMask = mask
        }
        return true
      }

      const connectPipeStep = (ax, ay, bx, by) => {
        const d = dirBetween({ x: ax, y: ay }, { x: bx, y: by })
        if (d === null) return
        const opp = (d + 2) % 4
        const ba = game.world.grid[ay][ax]
        const bb = game.world.grid[by][bx]
        if (ba && isDragPipeTool(ba.type)) ba.closedMask = (ba.closedMask || 0) & ~(1 << d)
        if (bb && isDragPipeTool(bb.type)) bb.closedMask = (bb.closedMask || 0) & ~(1 << opp)
      }

      // Step along Manhattan path: auto-bridge across belts/other pipes, and isolate parallel pipes
      let cx = ui.lastDragTile.x,
        cy = ui.lastDragTile.y
      placeDragPipe(cx, cy)
      let guard = 0
      while ((cx !== tile.x || cy !== tile.y) && guard++ < 32) {
        const nx = cx !== tile.x ? cx + Math.sign(tile.x - cx) : cx
        const ny = nx === cx && cy !== tile.y ? cy + Math.sign(tile.y - cy) : cy
        const d = dirBetween({ x: cx, y: cy }, { x: nx, y: ny })

        // If previous tile was a same-type pipe we stepped onto, passing through it on the same axis converts it to a bridge
        if (
          ui.pendingCrossTile &&
          ui.pendingCrossTile.x === cx &&
          ui.pendingCrossTile.y === cy &&
          d !== null &&
          d % 2 === ui.pendingCrossTile.axis
        ) {
          const exCross = game.world.grid[cy][cx]
          if (exCross && isDragPipeTool(exCross.type)) {
            placeAt(game, cx, cy, 'bridge', 0, true)
            connectPipeStep(ui.pendingCrossTile.prevX, ui.pendingCrossTile.prevY, cx, cy)
          }
          ui.pendingCrossTile = null
        }

        const existing = game.world.grid[ny][nx]
        if (!existing) {
          placeDragPipe(nx, ny)
          connectPipeStep(cx, cy, nx, ny)
        } else if (
          isBeltType(existing.type) ||
          (isDragPipeTool(existing.type) && existing.type !== ui.activeTool)
        ) {
          // Dragging across any belt or different pipe type -> auto-place bridge
          placeAt(game, nx, ny, 'bridge', 0, true)
          connectPipeStep(cx, cy, nx, ny)
          ui.pendingCrossTile = null
        } else if (isDragPipeTool(existing.type) && existing.type === ui.activeTool && d !== null) {
          // Same pipe type: defer bridging until user drags past it on the same axis (stopping = T-junction merge)
          ui.pendingCrossTile = { x: nx, y: ny, prevX: cx, prevY: cy, axis: d % 2 }
          connectPipeStep(cx, cy, nx, ny)
        } else {
          connectPipeStep(cx, cy, nx, ny)
          ui.pendingCrossTile = null
        }
        cx = nx
        cy = ny
      }
      ui.selectedCell = null
      updateHUD()
      updateInspector()
      ui.lastDragTile = tile
      return
    }

    if (isBeltType(ui.activeTool)) {
      let cx = ui.lastDragTile.x,
        cy = ui.lastDragTile.y
      let guard = 0
      while ((cx !== tile.x || cy !== tile.y) && guard++ < 32) {
        const nx = cx !== tile.x ? cx + Math.sign(tile.x - cx) : cx
        const ny = nx === cx && cy !== tile.y ? cy + Math.sign(tile.y - cy) : cy
        const d = dirBetween({ x: cx, y: cy }, { x: nx, y: ny })
        if (d !== null) {
          game.runtime.placeDir = d
          if (
            ui.pendingCrossTile &&
            ui.pendingCrossTile.x === cx &&
            ui.pendingCrossTile.y === cy &&
            d % 2 === ui.pendingCrossTile.axis
          ) {
            const exCross = game.world.grid[cy][cx]
            if (exCross && isBeltType(exCross.type)) {
              placeAt(game, cx, cy, 'bridge', 0, true)
            }
            ui.pendingCrossTile = null
          }
          const prevB = game.world.grid[cy][cx]
          if (!prevB && !isHub(game, cx, cy)) {
            placeAt(game, cx, cy, ui.activeTool, d, true)
          } else if (
            prevB &&
            prevB.type === ui.activeTool &&
            (!ui.pendingCrossTile || ui.pendingCrossTile.x !== cx || ui.pendingCrossTile.y !== cy)
          ) {
            prevB.dir = d
          }

          const existing = game.world.grid[ny][nx]
          if (!existing && !isHub(game, nx, ny) && !getObstacle(game, nx, ny)) {
            placeAt(game, nx, ny, ui.activeTool, d, true)
            ui.pendingCrossTile = null
          } else if (existing && isDragPipeTool(existing.type)) {
            // Belt dragging across any pipe -> auto-place bridge
            placeAt(game, nx, ny, 'bridge', 0, true)
            ui.pendingCrossTile = null
          } else if (existing && isBeltType(existing.type) && existing.dir % 2 !== d % 2) {
            // Belt dragging onto perpendicular belt: bridge if user drags through it
            ui.pendingCrossTile = { x: nx, y: ny, prevX: cx, prevY: cy, axis: d % 2 }
          } else if (
            existing &&
            isBeltType(existing.type) &&
            existing.type !== ui.activeTool &&
            existing.dir % 2 === d % 2
          ) {
            // Upgrade/replace along same axis (belt <-> insulated_belt)
            placeAt(game, nx, ny, ui.activeTool, d, true)
            ui.pendingCrossTile = null
          } else {
            ui.pendingCrossTile = null
          }
        }
        cx = nx
        cy = ny
      }
      ui.selectedCell = null
      updateHUD()
      updateInspector()
      ui.lastDragTile = tile
    }
  })

  canvas.addEventListener('pointerup', endPointer)

  canvas.addEventListener('pointercancel', endPointer)

  canvas.addEventListener('pointerleave', (e) => {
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
