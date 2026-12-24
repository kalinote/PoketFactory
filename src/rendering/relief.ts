import { game } from '@/app/session'
import type { WorldState } from '@/core/types/game'
import { COLS, ROWS } from '@/data/balance'
import { workshop as ws, suspended } from '@/ui/space/state'
import { ui } from '@/ui/state'
import { canvasContext } from '@/ui/dom'
import { columnAt, type Column } from '@/world/space/surface'
import { cellId, cellVolume, DOWN, terrain, adjacent, solid, liquidAt } from '@/world/space/geometry'
import { layerColor, drawContents } from './matter'
import { ctx } from './surface'

export function displayWorld() {
  return suspended() ? game.world : (ws.preview?.draft ?? game.world)
}
function box(x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color
  ctx.fillRect(x, y, w, h)
}

// Tile grain never changes during a flood. Keep it in a small atlas and
// composite the actual colour, waterline and current separately each frame.
// The surface stays orthographic. Each extra storey loses more skylight,
// even in the centre of a broad excavation, far from the contact shadow.
const strata = ['#796250', '#52433b', '#282426', '#252024', '#221e21', '#201b1e', '#1d191b', '#1b1719']
let grain: HTMLCanvasElement | undefined
function texture(seed: number, row: number) {
  if (!grain) {
    grain = document.createElement('canvas')
    grain.width = 38 * 32
    grain.height = 38 * (strata.length + 1)
    const g = canvasContext(grain)
    for (let u = 0; u < 32; u++) {
      const k = u * 73 + 43
      g.save()
      g.translate(38 * u, 0)
      for (const color of strata) {
        g.fillStyle = color
        g.fillRect(0, 0, 38, 38)
        g.fillStyle = '#160f162e'
        g.fillRect(0, 0, 38, 1)
        g.fillRect(0, 1, 1, 37)
        for (let i = 0; i < 5; i++) {
          const a = 3 + ((k * 13 + i * 47 + i * i * 3) % 31)
          const b = 2 + ((k * 7 + i * 11 + i * i) % 33)
          g.fillStyle = i === 2 ? '#f9daa212' : '#150d1735'
          g.fillRect(a, b, 1 + (b % 3), 1 + (a % 2))
        }
        g.translate(0, 38)
      }
      for (let i = 0; i < 7; i++) {
        const x = (k * 11 + i * 17) % 29,
          y = (k * 7 + i * 9) % 35
        g.fillStyle = i % 3 ? '#abe4d634' : '#0a273d38'
        g.fillRect(x, y, 3 + (x % 8), 1 + (i % 2))
      }
      g.restore()
    }
  }
  const smoothing = ctx.imageSmoothingEnabled
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(grain, (seed % 32) * 38, row * 38, 38, 38, 0, 0, 38, 38)
  ctx.imageSmoothingEnabled = smoothing
}
// Only the lower surface receives shade. The north and west lips occlude
// the sun. Opposite lips get a narrow contact shadow, never a raised rim.
// Limit the reach so the centre of even a single cell stays legible.
function recess(side: number, drop: number, wet: boolean) {
  const shade = side === 0 ? 13 : side === 3 ? 9 : 3.5
  const exposure = Math.min(1, drop)
  const reach = Math.min(19, shade * (0.45 + 0.55 * exposure + 0.24 * Math.max(0, drop - 1)))
  const opacity = (side === 0 ? 0.76 : side === 3 ? 0.55 : 0.32) * (wet ? 0.26 + 0.63 * exposure : 1)
  ctx.save()
  ctx.translate(19, 19)
  ctx.rotate((side * Math.PI) / 2)
  ctx.translate(-19, -19)
  ctx.globalAlpha = opacity
  const fade = ctx.createLinearGradient(0, 0, 0, reach)
  fade.addColorStop(0, '#0a0810')
  fade.addColorStop(0.16, '#0a0810af')
  fade.addColorStop(0.54, '#0b0a103b')
  fade.addColorStop(1, '#0b0a1000')
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, 38, reach)
  if (wet) {
    ctx.globalAlpha = 1
    box(0, 0, 38, 1.15, '#b4f5df89')
  }
  ctx.restore()
}

function pool(w: WorldState, c: Column, seed: number) {
  const { space: s } = w
  const layer = s.liquids.get(c.liquid)?.layers.at(-1)
  const tint = layer ? layerColor(layer) : '#3ab6d5'
  const depth = c.depth
  // Trace films should leave the floor visible. Increase both wetted
  // footprint and opacity continuously until the whole bed is covered.
  if (depth < 0.08) {
    ctx.save()
    ctx.beginPath()
    const size = 2 + 27 * Math.sqrt(depth / 0.08)
    ctx.ellipse(17 + (seed % 5), 17 + ((seed >> 3) % 5), size, size * 0.82, (seed % 5) * 0.5, 0, Math.PI * 2)
    ctx.clip()
    ctx.globalAlpha = 0.35 + depth * 4
    box(0, 0, 38, 38, tint)
    ctx.restore()
    return
  }
  ctx.globalAlpha = Math.min(1, depth * 2)
  box(0, 0, 38, 38, '#0d373b95')
  ctx.globalAlpha = Math.min(0.91, 0.39 + depth * 0.35)
  box(0, 0, 38, 38, tint)
  ctx.globalAlpha = Math.min(0.76, 0.3 + depth * 0.105) * Math.min(1, depth * 2)
  box(0, 0, 38, 38, '#052435')
  ctx.globalAlpha = 1
  const t = game.runtime.beltAnimTime
  texture(seed, strata.length)
  if (seed % 4 === 1) {
    const x = 10 + Math.sin(t * 1.6 + seed) * 2,
      y = 7 + (seed % 18)
    box(x, y, 6, 1.4, '#bcfaff77')
    box(x + 6, y - 1.4, 9, 1.4, '#bcfaff77')
  }
  const current = s.currents.get(c.liquid)
  if (current && current.rate > Math.max(0.01, cellVolume(w, c.liquid) * 0.00015)) {
    ctx.save()
    ctx.translate(19, 19)
    ctx.lineWidth = 1.65
    ctx.strokeStyle = '#bafdf3d1'
    ctx.beginPath()
    if (current.dir >= 4) {
      const pulse = (t * 1.8 + seed * 0.23) % 1
      ctx.arc(0, 0, 4 + 5 * (current.dir === DOWN ? 1 - pulse : pulse), 0, 2 * Math.PI)
    } else {
      const across = current.dir % 2 ? ([0, 2] as const) : ([1, 3] as const)
      const narrow = across.every((d) => solid(w, adjacent(s, c.liquid, d)))
      const next = adjacent(s, c.liquid, current.dir)
      const drop =
        next >= 0 &&
        !solid(w, adjacent(s, next, DOWN)) &&
        liquidAt(s, next) < liquidAt(s, c.liquid) - cellVolume(w, c.liquid) * 0.15
      const motion =
        (t * (0.45 + Math.min(0.85, (current.rate / cellVolume(w, c.liquid)) * 6)) + seed * 0.027) % 1
      ctx.rotate((current.dir * Math.PI) / 2)
      // Short travelling glints describe the current without turning a
      // full basin into an arrow grid. Chevrons mark constrictions.
      if (drop) {
        for (const r of [4, 10]) {
          const radius = r + motion * 5
          ctx.moveTo(radius, -15)
          ctx.ellipse(0, -15, radius, radius * 0.42, 0, 0, Math.PI)
        }
      }
      if (narrow) {
        for (const y of [-6, 10]) {
          const cy = y + 5 - 12 * motion
          ctx.moveTo(-5, cy + 3)
          ctx.lineTo(0, cy)
          ctx.lineTo(5, cy + 3)
        }
      } else {
        ctx.strokeStyle = seed % 5 === 1 ? '#bafff2a8' : '#bafdf358'
        ctx.translate((seed % 13) - 6, 7 - 14 * motion)
        ctx.moveTo(0, 6)
        ctx.lineTo(0, -6)
        if (seed % 5 === 1) {
          ctx.moveTo(-3, -2)
          ctx.lineTo(0, -6)
          ctx.lineTo(3, -2)
        }
      }
    }
    ctx.stroke()
    ctx.restore()
  }
  if ((layer?.temp ?? 0) > 80 || (s.phaseRates.get(c.liquid) ?? 0) > 1e-4) {
    ctx.strokeStyle = '#ffe4ad'
    ctx.beginPath()
    for (let i = 0; i < 3; i++) {
      const progress = (t * 1.3 + i * 0.4) % 1
      ctx.moveTo(24 + i * 3, 27 - 21 * progress)
      ctx.arc(23 + i * 3, 27 - 21 * progress, 1 + progress * 1.4, 0, 2 * Math.PI)
    }
    ctx.stroke()
  }
  if ((s.liquids.get(c.liquid)?.layers.length ?? 0) > 1 || s.deposits.has(c.liquid)) {
    box(4, 5, 6, 28, '#091d2e')
    drawContents(ctx, s, c.liquid, cellVolume(w, c.liquid), 5, 6, 4, 26)
  }
}

export function drawRelief(x0: number, y0: number, x1: number, y1: number, drawFloor: (c: Column) => void) {
  const w = displayWorld(),
    level = game.world.level,
    s = w.space
  const cols = new Map<number, Column>()
  const get = (x: number, y: number) => {
    const key = y * COLS + x
    let c = cols.get(key)
    if (!c) {
      c = columnAt(w, x, y, level, ws.reveal)
      cols.set(key, c)
    }
    return c
  }
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const id = cellId(x, y, level)
      if (
        level === 0 &&
        !s.panels.size &&
        !s.changed.has(cellId(x, y, -1)) &&
        !s.liquids.has(id) &&
        !s.deposits.has(id) &&
        terrain(w, id) !== 'water' &&
        !s.changed.has(id)
      )
        continue
      const c = get(x, y)
      if (c.cut) continue
      const wet = c.liquid >= 0 && c.depth > 0
      const cap = c.cap
      const bed = s.deposits.get(c.floor)
      if (!level && !wet && c.drop === undefined && !cap && !bed && c.bed === 0 && !s.changed.has(id))
        continue
      const t = ui.tileSize
      const seed = x * 1873 + y * 2137 + x * y * 101
      ctx.save()
      ctx.translate(x * t, y * t)
      ctx.scale(t / 38, t / 38)
      if (c.bed < 0 || s.changed.has(id)) texture(seed, Math.max(0, Math.min(strata.length - 1, -c.bed - 1)))
      if (cap && c.bed <= level) drawFloor(c)
      if (wet) pool(w, c, seed)
      if (c.drop !== undefined) {
        const l = s.liquids.get(c.drop)?.layers.at(-1)
        const fall = s.currents.get(c.drop)?.dir === DOWN
        const pulse = fall ? (game.runtime.beltAnimTime * 2.1 + seed * 0.2) % 1 : 0
        ctx.save()
        ctx.strokeStyle = ctx.fillStyle = l ? layerColor(l) : '#97e1eb'
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.ellipse(19, 23, 3 + 10 * pulse, 2 + 5 * pulse, 0, 0, Math.PI * 2)
        ctx.stroke()
        ctx.fillRect(18, fall ? 6 + 13 * pulse : 19, 2, fall ? 5 : 2)
        ctx.restore()
      }
      if (bed && !wet) drawContents(ctx, s, c.floor, cellVolume(w, c.floor), 2, 3, 34, 32)
      if (c.device >= 0 && c.device !== id && (!cap || c.bed <= level)) {
        ctx.strokeStyle = '#87c8cacc'
        ctx.setLineDash([4, 2])
        ctx.strokeRect(7, 6, 24, 24)
        ctx.setLineDash([])
      }
      const edge = (side: number, a: number, b: number) => {
        if (a < 0 || b < 0 || a >= COLS || b >= ROWS) return
        const near = get(a, b)
        if (near.liquid >= 0 && wet && near.depth >= 0.08 && c.depth >= 0.08) {
          // Submerged ledge, drawn only on the deeper side.
          const fall = near.bed - c.bed
          if (fall > 0 && c.depth > 1) {
            ctx.save()
            ctx.translate(19, 19)
            ctx.rotate((side * Math.PI) / 2)
            ctx.translate(-19, -19)
            box(0, 0, 38, Math.min(7, 2 + fall * 1.5), '#00203845')
            box(4 + (seed % 9), 0, 19, 1.4, '#aff9e641')
            ctx.restore()
          }
          return
        }
        const dz = near.top - c.top
        if (dz > 0.001 || (wet && !near.depth && dz >= -0.01))
          recess(side, Math.max(0, dz), wet && c.depth >= 0.08)
      }
      if (!cap || c.bed <= level) {
        edge(3, x - 1, y)
        edge(1, x + 1, y)
        edge(0, x, y - 1)
        edge(2, x, y + 1)
      }
      if (level > 0 && c.bed < level) box(0, 0, 38, 38, '#1028374a')
      ctx.restore()
    }
}
