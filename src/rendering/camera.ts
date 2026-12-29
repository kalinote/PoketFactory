import { fitCanvas } from './detail'
import { game } from '@/app/session'
import { COLS, HUB_SIZE, ROWS } from '@/data/balance'
import { canvas, ctx, stageWrap } from '@/rendering/surface'
import { element } from '@/ui/dom'
import { BASE_TILE, ui } from '@/ui/state'

export const cam = { x: 0, y: 0, zoom: 1, minZoom: 0.22, maxZoom: 2.2 }

function getActiveInspectorBottomOcclusion() {
  let occ = 0
  const inspBar = element('inspectorBar')
  if (inspBar && inspBar.classList.contains('show')) {
    occ = Math.max(occ, (inspBar.offsetHeight || 0) + 16)
  }
  const batchBar = element('batchDemolishBar')
  if (batchBar && batchBar.classList.contains('show')) {
    occ = Math.max(occ, (batchBar.offsetHeight || 0) + 16)
  }
  return occ
}

export function clampCamera() {
  const mapW = COLS * ui.tileSize * cam.zoom
  const mapH = ROWS * ui.tileSize * cam.zoom
  const margin = 80
  const side = element(ui.boxSelection ? 'batchDemolishBar' : 'inspectorBar')
  const shop = element('zWorkshop')
  const air = ui.airView ? element('airProbe').getBoundingClientRect() : null
  const portrait = air && air.width > ui.viewW * 0.7
  const tray = element('signalDock')
  const sideTray = !tray.hidden && !tray.classList.contains('picking') && tray.offsetWidth < ui.viewW * 0.65
  const trayWidth = sideTray ? tray.offsetWidth + 32 : 0
  const leftTray = sideTray && tray.offsetLeft < 40 ? trayWidth : 0
  const inset = sideTray
    ? trayWidth - leftTray
    : air
      ? portrait
        ? 0
        : ui.viewW - air.left
      : side.classList.contains('show') && side.offsetWidth < ui.viewW * 0.8
        ? side.offsetWidth + 36
        : 0
  const bottomMargin = portrait
    ? ui.viewH - air.top + 20
    : Math.max(
        !shop.hidden ? ui.viewH - shop.getBoundingClientRect().top + 22 : 110,
        getActiveInspectorBottomOcclusion() + 44,
        !tray.hidden && !sideTray ? tray.offsetHeight + 45 : 0,
      )
  const topMargin = !shop.hidden
    ? 124
    : portrait
      ? element('airTools').getBoundingClientRect().bottom + 16
      : 148
  if (mapW <= ui.viewW - inset - leftTray) {
    cam.x = (ui.viewW - inset + leftTray - mapW) / 2
  } else {
    cam.x = Math.min(margin + leftTray, Math.max(ui.viewW - inset - mapW - margin, cam.x))
  }
  if (mapH + bottomMargin + (portrait ? topMargin : 0) <= ui.viewH) {
    const idealY = portrait
      ? (ui.viewH - bottomMargin + topMargin - mapH) / 2
      : Math.min(margin, (ui.viewH - bottomMargin - mapH) / 2)
    cam.y = idealY
  } else {
    cam.y = Math.min(topMargin, Math.max(ui.viewH - mapH - bottomMargin, cam.y))
  }
}

// Camera shifts made to clear the inspector are temporary. A manual pan,
// resize or zoom always wins, including while switching between tabs.
let inspectorOffset: { from: { x: number; y: number }; to: { x: number; y: number; zoom: number } } | null =
  null
function atOffset() {
  const to = inspectorOffset?.to
  return to && cam.x === to.x && cam.y === to.y && cam.zoom === to.zoom
}
export function releaseInspectorOffset() {
  if (atOffset()) Object.assign(cam, inspectorOffset!.from)
  inspectorOffset = null
}

export function ensureSelectedVisibleAboveInspector() {
  const box = ui.boxSelection
  const target = box
    ? { x: Math.max(box.x1, box.x2), y: Math.max(box.y1, box.y2) }
    : ui.selectedCell || ui.selectedTerrain
  if (!target) return
  const bar = element(box ? 'batchDemolishBar' : 'inspectorBar')
  if (!bar.classList.contains('show')) return
  const rect = bar.getBoundingClientRect()
  const size = ui.tileSize * cam.zoom
  const right = cam.x + (target.x + 1) * size
  const bottom = cam.y + (target.y + 1) * size
  if (bottom > rect.top - 16 && right > rect.left - 16) {
    const from = atOffset() ? inspectorOffset!.from : { x: cam.x, y: cam.y }
    const width = box ? (Math.abs(box.x2 - box.x1) + 1) * size : size
    const height = box ? (Math.abs(box.y2 - box.y1) + 1) * size : size
    if (rect.left > width + 48) cam.x -= right - rect.left + 20
    else if (!box || rect.top > height + 80) cam.y -= bottom - rect.top + 16
    else return
    clampCamera()
    inspectorOffset = { from, to: { x: cam.x, y: cam.y, zoom: cam.zoom } }
  }
}

export function centerCamera(zoomLevel: number | null = null) {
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

export function zoomAround(factor: number, clientX: number | null = null, clientY: number | null = null) {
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
  const btn = element('btnRecenter', 'button')
  if (btn) btn.textContent = Math.round(cam.zoom * 100) + '%'
}

export function refreshCanvasDensity(dpr?: number) {
  ui.dpr = fitCanvas(canvas, ui.viewW, ui.viewH, dpr)
  ctx.setTransform(ui.dpr, 0, 0, ui.dpr, 0, 0)
}

export function resizeCanvas() {
  const rect = stageWrap.getBoundingClientRect()
  const { viewW, viewH } = ui
  ui.viewW = Math.max(200, Math.floor(rect.width))
  ui.viewH = Math.max(200, Math.floor(rect.height))
  ui.tileSize = BASE_TILE
  refreshCanvasDensity()

  canvas.style.width = ui.viewW + 'px'
  canvas.style.height = ui.viewH + 'px'

  if (!ui.cameraInitialized) {
    ui.cameraInitialized = true
    centerCamera(1)
  } else {
    cam.x += (ui.viewW - viewW) / 2
    cam.y += (ui.viewH - viewH) / 2
    const target = ui.selectedCell ?? ui.selectedTerrain ?? ui.targetTile
    if (target) {
      cam.x = ui.viewW / 2 - (target.x + 0.5) * ui.tileSize * cam.zoom
      cam.y = ui.viewH / 2 - (target.y + 0.5) * ui.tileSize * cam.zoom
    }
    clampCamera()
    ensureSelectedVisibleAboveInspector()
  }
}
