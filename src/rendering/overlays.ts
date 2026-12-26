import { canDrainToSurface } from '@/simulation/environment/media'
import { blocksPlanar } from '@/world/space/geometry'
import { columnAt } from '@/world/space/surface'
import { formatLevel } from '@/data/structure'
import { siteOf, UP } from '@/world/space/geometry'
import { drawConstruction, constructionLabel } from './construction'
import { column } from '@/simulation/environment/air'
import { workshop } from '@/ui/space/state'
import { placementView } from '@/ui/space/target'
import { game } from '@/app/session'
import { getChamberHost } from '@/buildings/chambers'
import { inferPipeDir } from '@/buildings/connections'
import { createBuilding } from '@/buildings/factory'
import { isBelt, isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { isBeltType, isDragPipeTool, isPowerFacility } from '@/buildings/kinds'
import { getBeltInputs } from '@/buildings/routing'
import { getTankHost } from '@/buildings/tanks'
import type { Building } from '@/core/types/building'
import { AMBIENT_TEMP, COLS, DX, DY, ROWS } from '@/data/balance'
import { RELAY_RANGE, TERMINAL_LINK_RANGE, TERMINAL_SUPPLY_RADIUS } from '@/data/buildings'
import { drawBeltChevrons, strokeBeltGeometry } from '@/rendering/belts'
import { drawArrow } from '@/rendering/items'
import { drawMachineTile } from '@/rendering/machines'
import { ctx, drawRoundedRect } from '@/rendering/surface'
import { getEnvTemp, getEnvWindSpeed, getTileBaseTemp } from '@/simulation/environment/temperature'
import { ui } from '@/ui/state'
import { getBuildingAt, getObstacle, inBounds } from '@/world/grid'
import { evaluatePlacement, hasHoverPreview } from '@/world/placement'
import { getBoxBounds, targetsInBox } from '@/world/selection'

export function drawOverlays() {
  drawThermalOverlay()
  drawPowerAndSelection()
  drawConstruction()
  if (!ui.route && !ui.pendingRoute) drawPlacementPreview()
}

function drawThermalOverlay() {
  // 4b. Thermal Environment & Building/Pipe Temperature Overlay
  if (ui.showThermalOverlay) {
    const getBuildingOverlayTemp = (bx: number, by: number, b: Building | null) => {
      if (!b) return null
      if (isChamber(b)) return typeof b.chamberTemp === 'number' ? b.chamberTemp : AMBIENT_TEMP
      if (b.type === 'chamber_ext') {
        const ch = getChamberHost(game, bx, by)
        return ch ? (typeof ch.b.chamberTemp === 'number' ? ch.b.chamberTemp : AMBIENT_TEMP) : null
      }
      if (isTankBuilding(b)) return typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP
      if (b.type === 'tank_ext') {
        const th = getTankHost(game, bx, by)
        return th ? (typeof th.b.temp === 'number' ? th.b.temp : AMBIENT_TEMP) : null
      }
      if (isContainer(b)) return typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP
      if (b.type === 'heat_pipe' || b.type === 'heat_exchanger' || b.type === 'cell' || b.type === 'caster') {
        return typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP
      }
      if (b.type === 'turbine' && typeof b.lastInTemp === 'number' && (b.genKW || 0) > 0) {
        return b.lastInTemp
      }
      if ((isBelt(b) || b.type === 'splitter') && b.item && typeof b.item.temp === 'number') {
        return b.item.temp
      }
      return null
    }

    ctx.save()
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const obs = getObstacle(game, x, y)
        const id = y * COLS + x
        const air = game.world.media.get(id)
        const envT = obs === 'water' ? getEnvTemp(game, x, y) : (air?.tempC ?? getEnvTemp(game, x, y))
        const baseT = getTileBaseTemp(game, x, y)
        const b = getBuildingAt(game, x, y)
        const bTemp = getBuildingOverlayTemp(x, y, b)
        const visT = bTemp !== null ? bTemp : envT

        let fill = null
        if (visT <= 0) {
          const cold = Math.min(1, Math.abs(visT) / 40)
          const a = 0.22 + cold * 0.34
          fill = `rgba(34, 211, 238, ${a.toFixed(2)})`
        } else if (visT < 22.5) {
          const a = Math.min(0.45, (23 - visT) * 0.06 + (obs === 'water' ? 0.14 : 0))
          fill = `rgba(56, 189, 248, ${a.toFixed(2)})`
        } else if (visT > 28) {
          const hot = Math.min(1, (visT - 28) / 140)
          const r = 249
          const g = Math.round(180 - hot * 125)
          const bl = Math.round(45 - hot * 40)
          const a = 0.14 + hot * 0.44
          fill = `rgba(${r}, ${g}, ${bl}, ${a.toFixed(2)})`
        } else if (obs === 'water') {
          fill = 'rgba(56, 189, 248, 0.16)'
        }
        if (fill) {
          ctx.fillStyle = fill
          ctx.fillRect(x * ui.tileSize, y * ui.tileSize, ui.tileSize, ui.tileSize)
        }
        const wb = getEnvWindSpeed(game, x, y)
        if (wb > 0.08) {
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)'
          ctx.lineWidth = 1.2
          ctx.strokeRect(x * ui.tileSize + 2, y * ui.tileSize + 2, ui.tileSize - 4, ui.tileSize - 4)
        }

        const water = obs === 'water' ? game.world.media.get(COLS * ROWS + id) : undefined
        const purity = water ? (water.fractions.water ?? 0) : 1
        const baseOxygen = column(game, id).fractions.o2 ?? 0
        const oxygen = air ? (air.fractions.o2 ?? 0) : baseOxygen
        if (ui.tileSize >= 28 && (purity < 0.99 || Math.abs(oxygen - baseOxygen) >= 0.01)) {
          const label =
            purity < 0.99 ? '水 ' + Math.round(purity * 100) + '%' : 'O₂ ' + Math.round(oxygen * 100) + '%'
          ctx.fillStyle = 'rgba(9,14,26,.85)'
          ctx.fillRect(x * ui.tileSize + 1, y * ui.tileSize + 1, ui.tileSize - 2, 11)
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.font = '700 9px sans-serif'
          ctx.fillStyle = purity < 0.99 || oxygen < baseOxygen ? '#fdba74' : '#99f6e4'
          ctx.fillText(label, (x + 0.5) * ui.tileSize, y * ui.tileSize + 7, ui.tileSize - 4)
        }
        if (bTemp !== null) {
          const label = `${Math.round(bTemp)}°`
          ctx.font = '700 8.5px sans-serif'
          const tw = ctx.measureText(label).width
          const pw = Math.max(18, tw + 6)
          const ph = 11
          const bx0 = (x + 0.5) * ui.tileSize - pw / 2
          const by0 = (y + 1) * ui.tileSize - ph - 1.5
          ctx.fillStyle = 'rgba(9, 14, 26, 0.80)'
          ctx.fillRect(bx0, by0, pw, ph)
          ctx.strokeStyle =
            bTemp <= 0
              ? 'rgba(34, 211, 238, 0.85)'
              : bTemp > 200
                ? 'rgba(248, 113, 113, 0.75)'
                : bTemp > 60
                  ? 'rgba(251, 146, 60, 0.70)'
                  : 'rgba(148, 163, 184, 0.45)'
          ctx.lineWidth = 0.8
          ctx.strokeRect(bx0, by0, pw, ph)
          ctx.fillStyle =
            bTemp <= 0
              ? '#67e8f9'
              : bTemp < 20
                ? '#93c5fd'
                : bTemp > 200
                  ? '#fca5a5'
                  : bTemp > 60
                    ? '#fdba74'
                    : '#f8fafc'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(label, (x + 0.5) * ui.tileSize, by0 + ph / 2 + 0.4)
        } else if (Math.abs(envT - baseT) >= 1.5 || obs === 'water' || envT <= 20) {
          ctx.fillStyle = envT <= 0 ? '#67e8f9' : envT > 60 ? '#fed7aa' : envT < 22 ? '#bae6fd' : '#e2e8f0'
          ctx.font = '700 8px sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'bottom'
          ctx.fillText(`${Math.round(envT)}°`, (x + 0.5) * ui.tileSize, (y + 1) * ui.tileSize - 2)
        }
      }
    }
    ctx.restore()
  }
}

function drawPowerAndSelection() {
  // 5. Power Grid Visualization (Global Power View OR Selected Relay/Terminal) + Selection highlight
  if (
    ui.showPowerOverlay ||
    ui.activeTool === 'terminal' ||
    ui.activeTool === 'relay' ||
    ui.activeTool === 'solar'
  ) {
    // Draw all terminal supply circles across the map
    ctx.save()
    const radPx = TERMINAL_SUPPLY_RADIUS * ui.tileSize
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const b = getBuildingAt(game, x, y)
        if (b && b.type === 'terminal') {
          const cx = (x + 0.5) * ui.tileSize
          const cy = (y + 0.5) * ui.tileSize
          ctx.fillStyle = 'rgba(56, 189, 248, 0.12)'
          ctx.beginPath()
          ctx.arc(cx, cy, radPx, 0, Math.PI * 2)
          ctx.fill()
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)'
          ctx.lineWidth = 1.6
          ctx.setLineDash([5, 4])
          ctx.stroke()
          ctx.setLineDash([])
        }
      }
    }
    // Draw all wireless power links across the map
    ctx.strokeStyle = '#38bdf8'
    ctx.lineWidth = 2.2
    ctx.shadowColor = '#38bdf8'
    ctx.shadowBlur = 7
    for (const lk of game.world.powerState.links) {
      ctx.beginPath()
      ctx.moveTo((lk.x1 + 0.5) * ui.tileSize, (lk.y1 + 0.5) * ui.tileSize)
      ctx.lineTo((lk.x2 + 0.5) * ui.tileSize, (lk.y2 + 0.5) * ui.tileSize)
      ctx.stroke()
    }
    ctx.restore()
  }

  if (ui.selectedCell) {
    const sb = getBuildingAt(game, ui.selectedCell.x, ui.selectedCell.y)
    if (!ui.showPowerOverlay && sb && (sb.type === 'relay' || sb.type === 'terminal')) {
      const scx = (ui.selectedCell.x + 0.5) * ui.tileSize
      const scy = (ui.selectedCell.y + 0.5) * ui.tileSize

      // If Terminal: draw blue semi-transparent circular supply range
      if (sb.type === 'terminal') {
        const radPx = TERMINAL_SUPPLY_RADIUS * ui.tileSize
        ctx.save()
        ctx.fillStyle = 'rgba(56, 189, 248, 0.16)'
        ctx.beginPath()
        ctx.arc(scx, scy, radPx, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)'
        ctx.lineWidth = 2
        ctx.setLineDash([6, 4])
        ctx.stroke()
        ctx.setLineDash([])
        ctx.restore()
      }

      // Draw glowing blue lines to all connected power facilities
      ctx.save()
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 2.4
      ctx.shadowColor = '#38bdf8'
      ctx.shadowBlur = 8
      for (const lk of game.world.powerState.links) {
        if (
          (lk.x1 === ui.selectedCell.x && lk.y1 === ui.selectedCell.y) ||
          (lk.x2 === ui.selectedCell.x && lk.y2 === ui.selectedCell.y)
        ) {
          ctx.beginPath()
          ctx.moveTo((lk.x1 + 0.5) * ui.tileSize, (lk.y1 + 0.5) * ui.tileSize)
          ctx.lineTo((lk.x2 + 0.5) * ui.tileSize, (lk.y2 + 0.5) * ui.tileSize)
          ctx.stroke()
        }
      }
      ctx.restore()
    }

    const px = ui.selectedCell.x * ui.tileSize
    const py = ui.selectedCell.y * ui.tileSize
    ctx.strokeStyle = '#38bdf8'
    ctx.lineWidth = 2.4
    drawRoundedRect(px + 1, py + 1, ui.tileSize - 2, ui.tileSize - 2, 6)
    ctx.stroke()
  } else if (ui.selectedTerrain) {
    const px = ui.selectedTerrain.x * ui.tileSize
    const py = ui.selectedTerrain.y * ui.tileSize
    ctx.strokeStyle = '#fbbf24'
    ctx.lineWidth = 2.2
    drawRoundedRect(px + 1, py + 1, ui.tileSize - 2, ui.tileSize - 2, 6)
    ctx.stroke()
  }
}

export function drawDemolitionOverlay(w: number) {
  // Long-press progress ring (delayed 120ms so quick taps never flash the ring)
  if (ui.longPressTile && !ui.boxSelecting && ui.longPressTimer) {
    const elapsed = performance.now() - ui.longPressStartTs
    const ringDelay = 120
    const ringDur = 200
    if (elapsed >= ringDelay) {
      const prog = Math.min(1, (elapsed - ringDelay) / ringDur)
      const r = Math.max(10, ui.tileSize * 0.3)
      const rx = Math.max(r + 4, ui.longPressTile.x * ui.tileSize - r * 0.45)
      const ry = Math.max(r + 4, ui.longPressTile.y * ui.tileSize - r * 0.45)
      ctx.save()
      ctx.globalAlpha = Math.min(1, prog * 2.5)
      ctx.fillStyle = 'rgba(15, 20, 30, 0.85)'
      ctx.beginPath()
      ctx.arc(rx, ry, r + 3, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = '#f87171'
      ctx.lineWidth = 2.8
      ctx.beginPath()
      ctx.arc(rx, ry, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog)
      ctx.stroke()
      ctx.restore()
    }
  }

  if (ui.rightDemolishTile && ui.rightDemolishTimer) {
    const elapsed = performance.now() - ui.rightDemolishStartTs
    const ringDelay = ui.rightDemolishRingDelay
    const ringDur = Math.max(40, ui.rightDemolishDuration - ringDelay)
    if (elapsed >= ringDelay) {
      const prog = Math.min(1, (elapsed - ringDelay) / ringDur)
      const r = Math.max(12, ui.tileSize * 0.36)
      const rx = (ui.rightDemolishTile.x + 0.5) * ui.tileSize
      const ry = (ui.rightDemolishTile.y + 0.5) * ui.tileSize
      ctx.save()
      ctx.globalAlpha = Math.min(1, prog * 2.5)
      ctx.fillStyle = 'rgba(15, 20, 30, 0.72)'
      ctx.beginPath()
      ctx.arc(rx, ry, r + 3, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = '#ef4444'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(rx, ry, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog)
      ctx.stroke()
      ctx.restore()
    }
  }

  if (ui.boxSelection) {
    const { minX, maxX, minY, maxY } = getBoxBounds(ui.boxSelection)
    const bx = minX * ui.tileSize
    const by = minY * ui.tileSize
    const bw = (maxX - minX + 1) * ui.tileSize
    const bh = (maxY - minY + 1) * ui.tileSize

    ctx.save()
    ctx.fillStyle = 'rgba(248, 113, 113, 0.16)'
    drawRoundedRect(bx + 1, by + 1, bw - 2, bh - 2, 6)
    ctx.fill()

    const box = ui.boxSelection
    const { buildings, panels, posts } = box.selected ?? targetsInBox(game, box, box.single, workshop)
    const count = buildings.length + panels.length + posts.length
    const size = ui.tileSize
    // Highlight the physical edges over the roof. Nested outlines keep
    // floors, roofs and machines distinct when they share the same cell.
    for (const { cell } of posts) {
      const { x, y } = siteOf(cell)
      ctx.strokeStyle = '#ffb060'
      ctx.lineWidth = 3
      ctx.strokeRect((x + 0.16) * size, (y + 0.16) * size, size * 0.68, size * 0.68)
    }
    for (const p of panels) {
      const { x, y } = siteOf(p.cell)
      ctx.save()
      ctx.translate((x + 0.5) * size, (y + 0.5) * size)
      ctx.fillStyle = '#ff6556'
      if (p.dir < UP) {
        ctx.rotate((p.dir * Math.PI) / 2)
        ctx.fillRect(-size / 2, -size / 2 - 2.5, size, 5)
      } else {
        const half = size / 2 - (p.dir === UP ? 5 : 9)
        ctx.fillStyle = '#fa533746'
        ctx.fillRect(-half, -half, 2 * half, 2 * half)
        ctx.strokeStyle = p.dir === UP ? '#ff9263' : '#ffe0a7'
        ctx.lineWidth = 2.4
        ctx.strokeRect(-half, -half, 2 * half, 2 * half)
      }
      ctx.restore()
    }
    for (const { x, y } of buildings) {
      ctx.strokeStyle = '#f87171'
      ctx.lineWidth = 2.2
      drawRoundedRect(x * ui.tileSize + 2, y * ui.tileSize + 2, ui.tileSize - 4, ui.tileSize - 4, 6)
      ctx.stroke()
    }

    // Dashed selection rectangle border
    ctx.strokeStyle = '#fca5a5'
    ctx.lineWidth = 2
    ctx.setLineDash([6, 4])
    drawRoundedRect(bx + 1.5, by + 1.5, bw - 3, bh - 3, 6)
    ctx.stroke()
    ctx.setLineDash([])

    // Live count pill on top of selection box
    if (ui.boxSelecting || count > 0) {
      const label = `已选 ${count} 项`
      ctx.font = '700 11px sans-serif'
      const tw = ctx.measureText(label).width + 12
      const lx = Math.max(4, Math.min(w - tw - 4, bx + bw / 2 - tw / 2))
      const ly = by >= 24 ? by - 22 : by + 4
      drawRoundedRect(lx, ly, tw, 18, 9)
      ctx.fillStyle = 'rgba(220, 38, 38, 0.92)'
      ctx.fill()
      ctx.fillStyle = '#fff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, lx + tw / 2, ly + 9.5)
    }
    ctx.restore()
  }
}

function drawPlacementPreview() {
  // 5b. Building placement preview (touch press-drag or desktop mouse hover)
  if (ui.buildPreview && hasHoverPreview(ui.activeTool)) {
    const { x, y } = ui.buildPreview
    const game = placementView(x, y, ui.activeTool, true)
    const ev = evaluatePlacement(game, x, y, ui.activeTool)
    const px = x * ui.tileSize
    const py = y * ui.tileSize
    const cx = px + ui.tileSize / 2
    const cy = py + ui.tileSize / 2

    // Preview wireless range circle & power links when placing terminal or relay
    if (ev.ok && (ui.activeTool === 'terminal' || ui.activeTool === 'relay' || ui.activeTool === 'solar')) {
      ctx.save()
      if (ui.activeTool === 'terminal') {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.14)'
        ctx.beginPath()
        ctx.arc(cx, cy, TERMINAL_SUPPLY_RADIUS * ui.tileSize, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)'
        ctx.lineWidth = 1.8
        ctx.setLineDash([5, 4])
        ctx.stroke()
        ctx.setLineDash([])
      }
      const linkRange = ui.activeTool === 'relay' ? RELAY_RANGE : TERMINAL_LINK_RANGE
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)'
      ctx.lineWidth = 2
      for (let ny = 0; ny < ROWS; ny++) {
        for (let nx = 0; nx < COLS; nx++) {
          const nb = getBuildingAt(game, nx, ny)
          if (!nb || !isPowerFacility(nb.type, nb.legacy)) continue
          if (ui.activeTool === 'solar' && nb.type !== 'terminal' && nb.type !== 'relay') continue
          const r = ui.activeTool === 'relay' || nb.type === 'relay' ? RELAY_RANGE : linkRange
          if (Math.hypot(x - nx, y - ny) <= r + 1e-6) {
            ctx.beginPath()
            ctx.moveTo(cx, cy)
            ctx.lineTo((nx + 0.5) * ui.tileSize, (ny + 0.5) * ui.tileSize)
            ctx.stroke()
          }
        }
      }
      ctx.restore()
    }

    // Tile highlight & semi-transparent building icon
    ctx.save()
    ctx.fillStyle = ev.ok ? 'rgba(52, 211, 153, 0.2)' : 'rgba(248, 113, 113, 0.24)'
    drawRoundedRect(px + 1, py + 1, ui.tileSize - 2, ui.tileSize - 2, 6)
    ctx.fill()

    ctx.globalAlpha = 0.62
    const existingUnder = getBuildingAt(game, x, y)
    const previewDir =
      (ui.activeTool === 'splitter' ||
        ui.activeTool === 'merger' ||
        ui.activeTool === 'storage' ||
        isBeltType(ui.activeTool)) &&
      existingUnder &&
      isBelt(existingUnder)
        ? existingUnder.dir
        : ui.activeTool === 'valve' && existingUnder && existingUnder.type === 'pipe'
          ? inferPipeDir(game, x, y)
          : game.runtime.placeDir
    const previewB = createBuilding(ui.activeTool, previewDir)
    if (isBelt(previewB)) {
      const beltW = ui.tileSize * 0.58
      const railW = beltW + Math.max(4, ui.tileSize * 0.14)
      const treadW = beltW * 0.72
      const pInputs = getBeltInputs(game, x, y)
      const pCap = pInputs.length === 0 ? 'round' : 'butt'
      if (ui.activeTool === 'insulated_belt') {
        strokeBeltGeometry(x, y, previewB, pInputs, ui.tileSize * 0.84, '#784918', pCap)
        strokeBeltGeometry(x, y, previewB, pInputs, ui.tileSize * 0.76, '#b47d3a', pCap)
      }
      strokeBeltGeometry(
        x,
        y,
        previewB,
        pInputs,
        railW,
        ui.activeTool === 'insulated_belt' ? '#64523a' : '#64748b',
        pCap,
      )
      strokeBeltGeometry(x, y, previewB, pInputs, beltW, '#222d42', pCap)
      strokeBeltGeometry(x, y, previewB, pInputs, treadW, '#1b2436', pCap)
      drawBeltChevrons(x, y, previewB, pInputs)
      drawArrow(
        cx + DX[previewB.dir] * ui.tileSize * 0.28,
        cy + DY[previewB.dir] * ui.tileSize * 0.28,
        previewDir,
        ui.tileSize * 0.15,
        '#fbbf24',
      )
    } else if (isDragPipeTool(ui.activeTool)) {
      const isHeat = ui.activeTool === 'heat_pipe'
      const isHP = ui.activeTool === 'hp_pipe'
      ctx.fillStyle = isHeat ? '#c2410c' : isHP ? '#b45309' : '#475569'
      ctx.beginPath()
      ctx.arc(cx, cy, ui.tileSize * 0.22, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = isHeat ? '#fdba74' : isHP ? '#fbbf24' : '#38bdf8'
      ctx.lineWidth = 2
      ctx.stroke()
    } else {
      drawMachineTile(x, y, previewB, true)
    }
    ctx.globalAlpha = 1

    ctx.strokeStyle = ev.ok ? '#34d399' : '#f87171'
    ctx.lineWidth = 2.2
    drawRoundedRect(px + 1, py + 1, ui.tileSize - 2, ui.tileSize - 2, 6)
    ctx.stroke()

    ctx.restore()
    const turn = isBelt(existingUnder) && existingUnder.type === ui.activeTool
    let badge = turn ? '点按转向' : ev.reason
    if (ev.ok && ui.activeTool === 'steam_trap') {
      const d = game.runtime.placeDir
      const nx = x + DX[d],
        ny = y + DY[d]
      if (inBounds(nx, ny) && !getBuildingAt(game, nx, ny)) {
        const t = ui.tileSize,
          tx = (nx + 0.5) * t,
          ty = (ny + 0.5) * t
        const col = columnAt(game.world, nx, ny)
        const blocked = blocksPlanar(game.world, nx, ny, d) || !canDrainToSurface(game, nx, ny)
        ctx.save()
        ctx.strokeStyle = blocked ? '#ff8f72' : '#83eeff'
        ctx.lineWidth = 2
        ctx.setLineDash([3, 3])
        ctx.beginPath()
        ctx.moveTo(cx, cy)
        ctx.lineTo(tx, ty)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.beginPath()
        ctx.ellipse(tx, ty, t * 0.29, t * 0.15, 0, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
        badge = blocked
          ? '出口朝向池内或接回低压管'
          : '排向 ' + formatLevel(col.bed) + ' · ' + (col.depth ? '已有液体' : '空坑')
      }
    }
    constructionLabel(badge, cx, cy, ev.ok || turn ? '#8de3bf' : '#ff9178')
  }
}
