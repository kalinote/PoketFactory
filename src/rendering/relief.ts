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
let grain: HTMLCanvasElement | undefined
function texture(seed: number, row: number) {
  if (!grain) {
    grain = document.createElement('canvas')
    grain.width = 38 * 32
    grain.height = 38 * 5
    const g = canvasContext(grain)
    const colors = ['#886444', '#70503a', '#543f34', '#40312e']
    for (let u = 0; u < 32; u++) {
      const k = u * 73 + 43
      g.save()
      g.translate(38 * u, 0)
      for (const color of colors) {
        g.fillStyle = color
        g.fillRect(0, 0, 38, 38)
        g.fillStyle = '#1e171966'
        g.fillRect(0, 0, 38, 1)
        g.fillRect(0, 0, 1, 38)
        for (let i = 0; i < 13; i++) {
          const a = (k + i * 53) % 33,
            b = (i * 193 + k * 11 + i * i) % 34
          g.fillStyle = a % 3 === 0 ? '#edc08b50' : '#20141246'
          g.fillRect(a, b, 2 + (b % 4), 1 + (a % 2))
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
  ctx.drawImage(grain, (seed % 32) * 38, row * 38, 38, 38, 0, 0, 38, 38)
}
// A wall lives entirely inside its lower tile. Bound the widths on
// opposing sides so even an eight-deep single shaft keeps a visible floor.
function cliff(seed: number, side: number, drop: number, wet: boolean, cut: boolean) {
  const height = Math.min(drop, 12)
  const deep = side === 0 ? 28 : side === 2 ? 5 : 13
  const h = Math.max(wet ? 2.5 : 0, (deep * height) / (height + 1.55))
  if (h < 0.25) return
  ctx.save()
  ctx.translate(19, 19)
  ctx.rotate((side * Math.PI) / 2)
  ctx.translate(-19, -19)
  const shadow = side === 0 ? Math.min(38 - h, 8 + height * 5) : side === 3 ? 6 : 3
  if (shadow > 0) {
    const fade = ctx.createLinearGradient(0, h, 0, h + shadow)
    fade.addColorStop(0, '#130e16c9')
    fade.addColorStop(1, '#140b1200')
    ctx.fillStyle = fade
    ctx.fillRect(0, h, 38, shadow)
  }
  const n = Math.max(1, Math.ceil(height))
  const dh = h / height
  const light = side === 1 || side === 2
  for (let i = 0; i < n; i++) {
    const y = height > 0 ? Math.max(0, h - (n - i) * dh) : 0
    const end = height > 0 ? h - (n - 1 - i) * dh : h
    const band = end - y
    const color = cut
      ? '#665043'
      : light
        ? ['#ce9355', '#b47e4b', '#8b6240']
        : ['#a86b3e', '#815032', '#694331']
    box(0, y, 38, band, typeof color === 'string' ? color : color[Math.min(i, 2)]!)
    if (band > 2) {
      for (let j = 0; j < 6; j++)
        box(
          (seed + i * 13 + 17 * j) % 34,
          y + 0.6 + (((j * 3 + seed) % 5) * band) / 7,
          2 + ((seed + i + j) % 3),
          1.3,
          j % 2 ? '#412a2080' : '#ffc8844e',
        )
      box(0, y, 38, 1, '#f5c28288')
    }
    box(0, end - Math.min(1.5, band / 2), 38, Math.min(1.5, band / 2), '#241820bc')
  }
  box(0, 0, 38, 1.6, cut ? '#b59370' : wet ? '#e2ce89' : '#ffd08b')
  box(0, 0, 38, 0.8, '#221c13dd')
  if (wet) box(0, h - 0.7, 38, 1.6, '#92edd8')
  ctx.restore()
}

function pool(w: WorldState, c: Column, seed: number) {
  const { space: s } = w
  const layer = s.liquids.get(c.liquid)?.layers.at(-1)
  const tint = layer ? layerColor(layer) : '#3ab6d5'
  const depth = c.depth
  box(0, 0, 38, 38, '#0d373b95')
  ctx.globalAlpha = Math.min(0.91, 0.39 + depth * 0.35)
  box(0, 0, 38, 38, tint)
  ctx.globalAlpha = Math.min(0.76, 0.3 + depth * 0.105)
  box(0, 0, 38, 38, '#052435')
  ctx.globalAlpha = 1
  const t = game.runtime.beltAnimTime
  texture(seed, 4)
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
      const wet = c.depth > 0
      const cap = c.cap
      const bed = s.deposits.get(c.floor)
      if (!level && !wet && !cap && !bed && c.bed === 0 && !s.changed.has(id)) continue
      const t = ui.tileSize
      const seed = x * 1873 + y * 2137 + x * y * 101
      ctx.save()
      ctx.translate(x * t, y * t)
      ctx.scale(t / 38, t / 38)
      if (c.bed < 0 || s.changed.has(id)) texture(seed, Math.max(0, Math.min(3, -c.bed - 1)))
      if (cap && c.bed <= level) drawFloor(c)
      if (wet) pool(w, c, seed)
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
        if (near.depth > 0 && wet) {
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
          cliff(seed, side, Math.max(0, dz), wet, level < 0)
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
