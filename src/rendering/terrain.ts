import { drawDeposit } from './deposits'
import { game } from '@/app/session'
import { COLS, HUB_SIZE, ROWS } from '@/data/balance'
import { ctx } from '@/rendering/surface'
import { canvasContext } from '@/ui/dom'
import { ui } from '@/ui/state'
import { getObstacle, getOre } from '@/world/grid'

function ensureTerrainCache() {
  if (!ui.terrainCacheDirty && ui.terrainCacheCanvas) return ui.terrainCacheCanvas
  const T = 48
  if (!ui.terrainCacheCanvas) ui.terrainCacheCanvas = document.createElement('canvas')
  ui.terrainCacheCanvas.width = COLS * T
  ui.terrainCacheCanvas.height = ROWS * T
  const tc = canvasContext(ui.terrainCacheCanvas)
  tc.clearRect(0, 0, COLS * T, ROWS * T)

  ui.cachedWaterTiles = []
  // 1. Floor tiles, rocks & ore veins baked once per map seed
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const px = x * T,
        py = y * T
      tc.fillStyle =
        game.world.level > 0
          ? (x + y) % 2
            ? '#243b44'
            : '#223840'
          : game.world.level < 0
            ? (x + y) % 2
              ? '#423a30'
              : '#39352e'
            : (x + y) % 2 === 0
              ? game.world.currentBiome.floorA
              : game.world.currentBiome.floorB
      tc.fillRect(px, py, T, T)
      // Recessed panels with scattered rivets and soft variation across the floor.
      tc.fillStyle = '#73969713'
      tc.fillRect(px, py, T, T)
      tc.fillStyle = '#020d1914'
      if ((x * 7 + y * 17 + x * y) % 5 === 1) tc.fillRect(px, py, T, T)
      tc.fillStyle = '#a4b2bd42'
      tc.fillRect(px + 2, py + 2, 2, 2)
      if (x % 4 === 0 && y % 4 === 0) {
        tc.fillRect(px, py, 8, 1)
        tc.fillRect(px, py, 1, 8)
      }
      tc.strokeStyle = 'rgba(148, 163, 184, 0.045)'
      tc.lineWidth = 1
      tc.strokeRect(px + 0.5, py + 0.5, T - 1, T - 1)

      const obs = getObstacle(game, x, y)
      if (obs === 'water') {
        ui.cachedWaterTiles.push({
          x,
          y,
          wT: getObstacle(game, x, y - 1) === 'water',
          wR: getObstacle(game, x + 1, y) === 'water',
          wB: getObstacle(game, x, y + 1) === 'water',
          wL: getObstacle(game, x - 1, y) === 'water',
        })
        continue
      } else if (obs === 'rock' && game.world.level !== 0) {
        const shift = (17 * x + 13 * y) % 9
        tc.fillStyle = '#695141'
        tc.fillRect(px + 1, py + 1, T - 1, T - 1)
        tc.fillStyle = '#7a6251'
        tc.fillRect(px + 1, py + 1, T - 1, 3)
        tc.fillStyle = '#5e493d'
        tc.fillRect(px + 1, py + 31 - shift, T - 1, 9)
        tc.fillRect(px + 11 + shift, py + 9, 6, 4)
        tc.fillStyle = '#89705a'
        tc.fillRect(px + shift + 25, py + 16, 7, 4)
        tc.fillRect(px + 9, py + 29 - shift, 13, 3)
        continue
      } else if (obs === 'rock') {
        tc.save()
        const tilt = (((x * 17 + y * 29) % 11) - 5) * 0.07
        tc.translate(px + T / 2, py + T / 2)
        tc.rotate(tilt)
        tc.translate(-px - T / 2, -py - T / 2)
        // Drop shadow under rock
        tc.fillStyle = 'rgba(0,0,0,0.28)'
        tc.beginPath()
        tc.ellipse(px + T * 0.52, py + T * 0.8, T * 0.34, T * 0.12, 0, 0, Math.PI * 2)
        tc.fill()
        tc.fillStyle = game.world.currentBiome.rock
        tc.beginPath()
        tc.moveTo(px + T * 0.5, py + T * 0.14)
        tc.lineTo(px + T * 0.84, py + T * 0.36)
        tc.lineTo(px + T * 0.76, py + T * 0.82)
        tc.lineTo(px + T * 0.22, py + T * 0.84)
        tc.lineTo(px + T * 0.15, py + T * 0.4)
        tc.closePath()
        tc.fill()
        tc.fillStyle = game.world.currentBiome.rockHi
        tc.beginPath()
        tc.moveTo(px + T * 0.5, py + T * 0.14)
        tc.lineTo(px + T * 0.84, py + T * 0.36)
        tc.lineTo(px + T * 0.52, py + T * 0.52)
        tc.lineTo(px + T * 0.28, py + T * 0.36)
        tc.closePath()
        tc.fill()
        tc.fillStyle = '#0c112059'
        tc.beginPath()
        tc.moveTo(px + T * 0.52, py + T * 0.52)
        tc.lineTo(px + T * 0.84, py + T * 0.36)
        tc.lineTo(px + T * 0.76, py + T * 0.82)
        tc.lineTo(px + T * 0.43, py + T * 0.83)
        tc.fill()
        tc.fillStyle = '#fdf6df42'
        tc.fillRect(px + T * 0.37, py + T * 0.29, 6, 2)
        tc.fillStyle = game.world.currentBiome.rockHi
        tc.fillRect(px + T * 0.06, py + T * 0.68, 5, 4)
        tc.fillRect(px + T * 0.17, py + T * 0.84, 3, 3)
        tc.restore()
        continue
      }

      const ore = getOre(game, x, y)
      if (ore) drawDeposit(tc, x, y, ore, T)
    }
  }

  // 2. Bake static water shore halo, unified water fill & outer shoreline rim
  if (ui.cachedWaterTiles.length > 0) {
    const inset = 2
    const cr = T * 0.28
    const traceW = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      rTL: number,
      rTR: number,
      rBR: number,
      rBL: number,
    ) => {
      tc.beginPath()
      tc.moveTo(x0 + rTL, y0)
      tc.lineTo(x1 - rTR, y0)
      if (rTR > 0) tc.quadraticCurveTo(x1, y0, x1, y0 + rTR)
      tc.lineTo(x1, y1 - rBR)
      if (rBR > 0) tc.quadraticCurveTo(x1, y1, x1 - rBR, y1)
      tc.lineTo(x0 + rBL, y1)
      if (rBL > 0) tc.quadraticCurveTo(x0, y1, x0, y1 - rBL)
      tc.lineTo(x0, y0 + rTL)
      if (rTL > 0) tc.quadraticCurveTo(x0, y0, x0 + rTL, y0)
      tc.closePath()
    }
    tc.fillStyle = 'rgba(56, 189, 248, 0.12)'
    for (const wt of ui.cachedWaterTiles) {
      const x0 = wt.x * T + (wt.wL ? 0 : -1),
        y0 = wt.y * T + (wt.wT ? 0 : -1)
      const x1 = (wt.x + 1) * T + (wt.wR ? 0 : 1),
        y1 = (wt.y + 1) * T + (wt.wB ? 0 : 1)
      traceW(
        x0,
        y0,
        x1,
        y1,
        !wt.wT && !wt.wL ? cr + 2 : 0,
        !wt.wT && !wt.wR ? cr + 2 : 0,
        !wt.wB && !wt.wR ? cr + 2 : 0,
        !wt.wB && !wt.wL ? cr + 2 : 0,
      )
      tc.fill()
    }
    for (const wt of ui.cachedWaterTiles) {
      const water = tc.createRadialGradient(
        (wt.x + 0.5) * T,
        (wt.y + 0.5) * T,
        0,
        (wt.x + 0.5) * T,
        (wt.y + 0.5) * T,
        T * 0.7,
      )
      water.addColorStop(0, '#0f4a64')
      water.addColorStop(1, '#0d425a')
      tc.fillStyle = water
      const x0 = wt.x * T + (wt.wL ? 0 : inset),
        y0 = wt.y * T + (wt.wT ? 0 : inset)
      const x1 = (wt.x + 1) * T - (wt.wR ? 0 : inset),
        y1 = (wt.y + 1) * T - (wt.wB ? 0 : inset)
      traceW(
        x0,
        y0,
        x1,
        y1,
        !wt.wT && !wt.wL ? cr : 0,
        !wt.wT && !wt.wR ? cr : 0,
        !wt.wB && !wt.wR ? cr : 0,
        !wt.wB && !wt.wL ? cr : 0,
      )
      tc.fill()
    }
    tc.strokeStyle = 'rgba(125, 211, 252, 0.45)'
    tc.lineWidth = 1.5
    for (const wt of ui.cachedWaterTiles) {
      const x0 = wt.x * T + (wt.wL ? 0 : inset),
        y0 = wt.y * T + (wt.wT ? 0 : inset)
      const x1 = (wt.x + 1) * T - (wt.wR ? 0 : inset),
        y1 = (wt.y + 1) * T - (wt.wB ? 0 : inset)
      const rTL = !wt.wT && !wt.wL ? cr : 0,
        rTR = !wt.wT && !wt.wR ? cr : 0,
        rBR = !wt.wB && !wt.wR ? cr : 0,
        rBL = !wt.wB && !wt.wL ? cr : 0
      if (!wt.wT) {
        tc.beginPath()
        tc.moveTo(x0 + rTL, y0)
        tc.lineTo(x1 - rTR, y0)
        tc.stroke()
      }
      if (!wt.wR) {
        tc.beginPath()
        tc.moveTo(x1, y0 + rTR)
        tc.lineTo(x1, y1 - rBR)
        tc.stroke()
      }
      if (!wt.wB) {
        tc.beginPath()
        tc.moveTo(x1 - rBR, y1)
        tc.lineTo(x0 + rBL, y1)
        tc.stroke()
      }
      if (!wt.wL) {
        tc.beginPath()
        tc.moveTo(x0, y1 - rBL)
        tc.lineTo(x0, y0 + rTL)
        tc.stroke()
      }
      if (rTL > 0) {
        tc.beginPath()
        tc.moveTo(x0, y0 + rTL)
        tc.quadraticCurveTo(x0, y0, x0 + rTL, y0)
        tc.stroke()
      }
      if (rTR > 0) {
        tc.beginPath()
        tc.moveTo(x1 - rTR, y0)
        tc.quadraticCurveTo(x1, y0, x1, y0 + rTR)
        tc.stroke()
      }
      if (rBR > 0) {
        tc.beginPath()
        tc.moveTo(x1, y1 - rBR)
        tc.quadraticCurveTo(x1, y1, x1 - rBR, y1)
        tc.stroke()
      }
      if (rBL > 0) {
        tc.beginPath()
        tc.moveTo(x0 + rBL, y1)
        tc.quadraticCurveTo(x0, y1, x0, y1 - rBL)
        tc.stroke()
      }
    }
  }
  ui.terrainCacheDirty = false
  return ui.terrainCacheCanvas
}

export function drawTerrain(
  w: number,
  h: number,
  visX0: number,
  visY0: number,
  visX1: number,
  visY1: number,
) {
  // 1. Blit pre-baked static terrain chunk (floor, grid, rocks, ore veins, water ponds) in 1 drawImage call!
  const terrain = ensureTerrainCache()
  ctx.drawImage(terrain, 0, 0, w, h)

  if (ui.activeTool !== 'pan') {
    ctx.save()
    ctx.strokeStyle = '#bcdbdd21'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let x = visX0; x <= visX1 + 1; x++) {
      ctx.moveTo(x * ui.tileSize, 0)
      ctx.lineTo(x * ui.tileSize, h)
    }
    for (let y = visY0; y <= visY1 + 1; y++) {
      ctx.moveTo(0, y * ui.tileSize)
      ctx.lineTo(w, y * ui.tileSize)
    }
    ctx.stroke()
    ctx.restore()
  }
  // 1b. Lightweight animated water shimmer only on water tiles
  if (ui.cachedWaterTiles.length > 0) {
    ctx.save()
    ctx.strokeStyle = '#7dd3fc'
    ctx.globalAlpha = 0.28
    ctx.lineWidth = 1.2
    for (const wt of ui.cachedWaterTiles) {
      if (wt.x < visX0 || wt.x > visX1 || wt.y < visY0 || wt.y > visY1) continue
      const px = wt.x * ui.tileSize
      const py = wt.y * ui.tileSize
      const wave = Math.sin(game.runtime.beltAnimTime * 2.0 + wt.x * 0.85 + wt.y * 0.65) * 2.2
      const wy = py + ui.tileSize * (0.32 + ((wt.x * 11 + wt.y * 7) % 8) * 0.045) + wave * 0.45
      ctx.globalAlpha = 0.28 + wave * 0.06
      ctx.beginPath()
      ctx.moveTo(px + ui.tileSize * 0.44 + wave, wy + 5)
      ctx.lineTo(px + ui.tileSize * 0.67 + wave, wy + 5)
      ctx.moveTo(px + ui.tileSize * 0.24, wy)
      ctx.quadraticCurveTo(px + ui.tileSize * 0.5, wy - 2.6, px + ui.tileSize * 0.76, wy)
      ctx.stroke()
    }
    ctx.restore()
  }

  if (game.world.level !== 0) return
  // 2. Central 4x4 Hub
  const hx = game.world.hubOrigin.x * ui.tileSize
  const hy = game.world.hubOrigin.y * ui.tileSize
  const hs = ui.tileSize * HUB_SIZE
  // Draw in a fixed local coordinate system, with one illuminated intake per tile.
  ctx.save()
  ctx.translate(hx + hs / 2, hy + hs / 2)
  ctx.scale(hs / 152, hs / 152)
  const casing = (r: number, fill: string, stroke: string) => {
    ctx.beginPath()
    for (let i = 0; i < 4; i++) {
      ctx.lineTo(-r + 12, -r)
      ctx.lineTo(r - 12, -r)
      ctx.rotate(Math.PI / 2)
    }
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    ctx.strokeStyle = stroke
    ctx.lineWidth = 2
    ctx.stroke()
  }
  casing(74, '#203339', '#65b6b9')
  casing(60, '#101e24', '#0c1619')
  casing(55, '#273c40', '#496267')
  for (let side = 0; side < 4; side++) {
    for (let i = 0; i < HUB_SIZE; i++) {
      const center = (i + 0.5) * 38 - 76
      ctx.fillStyle = '#0e191d'
      ctx.fillRect(center - 10, -74, 20, 12)
      ctx.fillStyle = '#78e5de'
      ctx.fillRect(center - 7, -72, 14, 3)
      ctx.fillStyle = '#345258'
      ctx.fillRect(center - 6, -67, 12, 2)
    }
    ctx.fillStyle = '#ffbd58'
    ctx.fillRect(-42, -50, 9, 3)
    ctx.fillRect(-30, -50, 4, 3)
    ctx.fillStyle = '#111f22'
    ctx.fillRect(37, -45, 6, 6)
    ctx.fillStyle = '#99aeb0'
    ctx.fillRect(38, -44, 4, 3)
    ctx.rotate(Math.PI / 2)
  }
  // Three faces of a cargo crate.
  ctx.translate(0, -13)
  for (const color of ['#ffe2a0', '#f7b451', '#cd803b']) {
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(-20, -11.5)
    ctx.lineTo(0, -23)
    ctx.lineTo(20, -11.5)
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
    ctx.strokeStyle = '#192629'
    ctx.stroke()
    ctx.rotate((2 * Math.PI) / 3)
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '700 18px system-ui'
  ctx.fillStyle = '#f5f2e6'
  ctx.fillText('交易中心', 0, 41)
  ctx.restore()
}
