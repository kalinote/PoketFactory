import { hashSeed, mulberry32 } from '@/core/random'
import { drawDeposit } from './deposits'
import { skyLevel } from '@/world/space/surface'
import { workshop } from '@/ui/space/state'
import { game } from '@/app/session'
import { COLS, HUB_SIZE, ROWS } from '@/data/balance'
import { ctx } from '@/rendering/surface'
import { canvasContext } from '@/ui/dom'
import { ui } from '@/ui/state'
import { getObstacle, getOre } from '@/world/grid'

function ensureTerrainCache() {
  const reset = ui.terrainCacheDirty || !ui.terrainCacheCanvas
  if (!reset && !ui.terrainCells.size) return ui.terrainCacheCanvas!
  const T = ui.tileSize
  if (!ui.terrainCacheCanvas) ui.terrainCacheCanvas = document.createElement('canvas')
  if (reset) {
    ui.terrainCacheCanvas.width = COLS * T
    ui.terrainCacheCanvas.height = ROWS * T
  }
  const tc = canvasContext(ui.terrainCacheCanvas)
  if (reset) tc.clearRect(0, 0, COLS * T, ROWS * T)

  const seed = hashSeed(game.world.mapSeed)
  // 1. Floor tiles, rocks & ore veins baked once per map seed
  const positions = reset ? Array.from({ length: COLS * ROWS }, (_, i) => i) : ui.terrainCells
  for (const position of positions) {
    const x = position % COLS,
      y = Math.floor(position / COLS)
    const px = x * T,
      py = y * T
    const w = game.world
    const rng = mulberry32(seed ^ ((y * COLS + x + 1) * 7919))
    const roll = (n: number) => Math.floor(rng() * n)
    const dark = w.level < 0
    const obs = getObstacle(game, x, y)
    const biome = w.currentBiome
    tc.fillStyle = dark ? ['#504137', '#4b4036', '#493c33'][roll(3)]! : roll(2) ? biome.floorA : biome.floorB
    tc.fillRect(px, py, T, T)
    const specks = ['#182e2021', '#e7ed9922', '#f1eeae1c', '#22392320']
    for (let k = 0; k < 6; k++) {
      tc.fillStyle = specks[roll(4)]!
      tc.fillRect(px + roll(T - 5), py + roll(T - 3), roll(3) + 1, roll(2) + 1)
    }
    if (!dark && (!obs || (obs === 'earth' && workshop.follow)) && !getOre(game, x, y) && !roll(9)) {
      const a = px + roll(T - 15),
        b = py + roll(T - 15) + 7
      for (let j = 0; j < 3; j++) {
        const m = a + roll(12),
          n = b + roll(5)
        tc.fillStyle = '#213326ac'
        tc.fillRect(m, n + 1, 2, 2 + roll(4))
        tc.fillStyle = ['#88965c', '#b8b669', '#87a463'][roll(3)]!
        tc.fillRect(m, n - 2, 2, 3)
      }
    }
    tc.fillStyle = '#1b2e212c'
    tc.fillRect(px, py, T, 1)
    tc.fillRect(px, py + 1, 1, T - 1)
    if (obs === 'water') {
      continue
    } else if (obs === 'earth' && !workshop.follow) {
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
    } else if (obs === 'rock' && !(workshop.follow && skyLevel(w, x, y) > 0)) {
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

  ui.terrainCells.clear()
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
  // Water and cut faces are dynamic and rendered separately.
  const terrain = ensureTerrainCache()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(terrain, 0, 0, w, h)
  ctx.imageSmoothingEnabled = true

  if (ui.activeTool !== 'pan' || (workshop.open && workshop.page === 'edit')) {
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
