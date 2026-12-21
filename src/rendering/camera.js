import { BASE_TILE, canvas, ctx, stageWrap } from '@/rendering/surface'
import { COLS, HUB_SIZE, ROWS } from '@/data/balance'
import { game } from '@/app/session'
import { render } from '@/rendering/renderer'
import { ui } from '@/ui/state'

export const cam = { x: 0, y: 0, zoom: 1, minZoom: 0.22, maxZoom: 2.2 }

function getActiveInspectorBottomOcclusion() {
  let occ = 0
  const inspBar = document.getElementById('inspectorBar')
  if (inspBar && inspBar.classList.contains('show')) {
    occ = Math.max(occ, (inspBar.offsetHeight || 0) + 16)
  }
  const batchBar = document.getElementById('batchDemolishBar')
  if (batchBar && batchBar.classList.contains('show')) {
    occ = Math.max(occ, (batchBar.offsetHeight || 0) + 16)
  }
  return occ
}

export function clampCamera() {
  const mapW = COLS * ui.tileSize * cam.zoom
  const mapH = ROWS * ui.tileSize * cam.zoom
  const margin = 80
  const bottomMargin = Math.max(110, getActiveInspectorBottomOcclusion() + 44)
  if (mapW <= ui.viewW) {
    cam.x = (ui.viewW - mapW) / 2
  } else {
    cam.x = Math.min(margin, Math.max(ui.viewW - mapW - margin, cam.x))
  }
  if (mapH + bottomMargin <= ui.viewH) {
    const idealY = Math.min(margin, (ui.viewH - bottomMargin - mapH) / 2)
    cam.y = idealY
  } else {
    cam.y = Math.min(margin, Math.max(ui.viewH - mapH - bottomMargin, cam.y))
  }
}

export function ensureSelectedVisibleAboveInspector() {
  const target = ui.selectedCell || ui.selectedTerrain
  if (!target) return
  const occ = getActiveInspectorBottomOcclusion()
  if (occ <= 0) return
  const tileBottomY = cam.y + (target.y + 1) * ui.tileSize * cam.zoom
  const safeBottomY = ui.viewH - occ - 26
  if (tileBottomY > safeBottomY) {
    cam.y -= tileBottomY - safeBottomY
    clampCamera()
    render()
  }
}

export function centerCamera(zoomLevel = null) {
  if (zoomLevel !== null) {
    cam.zoom = Math.max(cam.minZoom, Math.min(cam.maxZoom, zoomLevel))
  } else {
    cam.zoom = 1
  }
  const cx = (game.world.hubOrigin.x + HUB_SIZE / 2) * ui.tileSize
  const cy = (game.world.hubOrigin.y + HUB_SIZE / 2) * ui.tileSize
  cam.x = ui.viewW / 2 - cx * cam.zoom
  cam.y = ui.viewH / 2 - cy * cam.zoom
  clampCamera()
  updateZoomLabel()
}

export function zoomAround(factor, clientX = null, clientY = null) {
  const rect = canvas.getBoundingClientRect()
  const sx = clientX !== null ? clientX - rect.left : ui.viewW / 2
  const sy = clientY !== null ? clientY - rect.top : ui.viewH / 2
  const wx = (sx - cam.x) / cam.zoom
  const wy = (sy - cam.y) / cam.zoom
  cam.zoom = Math.max(cam.minZoom, Math.min(cam.maxZoom, cam.zoom * factor))
  cam.x = sx - wx * cam.zoom
  cam.y = sy - wy * cam.zoom
  clampCamera()
  updateZoomLabel()
}

export function updateZoomLabel() {
  const btn = document.getElementById('btnRecenter')
  if (btn) btn.textContent = Math.round(cam.zoom * 100) + '%'
}

export function resizeCanvas() {
  const rect = stageWrap.getBoundingClientRect()
  ui.viewW = Math.max(200, Math.floor(rect.width))
  ui.viewH = Math.max(200, Math.floor(rect.height))
  ui.tileSize = BASE_TILE
  ui.dpr = Math.min(window.devicePixelRatio || 1, 2)

  canvas.style.width = ui.viewW + 'px'
  canvas.style.height = ui.viewH + 'px'
  canvas.width = Math.round(ui.viewW * ui.dpr)
  canvas.height = Math.round(ui.viewH * ui.dpr)
  ctx.setTransform(ui.dpr, 0, 0, ui.dpr, 0, 0)

  if (!ui.cameraInitialized) {
    ui.cameraInitialized = true
    centerCamera(1)
  } else {
    clampCamera()
  }
  render()
}
