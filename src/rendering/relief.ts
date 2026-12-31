import { game } from '@/app/session'
import type { WorldState } from '@/core/types/game'
import { DIRECTIONS } from '@/core/directions'
import { COLS, ROWS } from '@/data/balance'
import { workshop as ws } from '@/ui/space/state'
import { ui } from '@/ui/state'
import { canvasContext } from '@/ui/dom'
import { terrainColumn, terracesOf, type Column } from '@/world/space/surface'
import { AREA } from '@/data/atmosphere'
import { cellId, cellVolume, terrain, solid, UP } from '@/world/space/geometry'
import { layerColor, drawContents } from './matter'
import { ctx } from './surface'
import { projectDevices } from './projection'
import { drawWaves } from './liquidWaves'
import { detail, FINE, OVERVIEW } from './detail'
import { LiquidMotion } from './liquidMotion'

const motion = new LiquidMotion()

export function displayWorld() {
  return ws.preview?.draft ?? game.world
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
// Lazily allocate only the depth bands in view. At 64 texels per tile
// these strips stay within 2048 px, and never filter across different beds.
const grain = new Map<number, HTMLCanvasElement>()
const pitch = 64
function texture(seed: number, row: number) {
  const color = strata[row]
  if (detail.level === OVERVIEW) {
    if (color) box(0, 0, 38, 38, color)
    return
  }
  let strip = grain.get(row)
  if (!strip) {
    strip = document.createElement('canvas')
    strip.width = pitch * 32
    strip.height = pitch
    const g = canvasContext(strip)
    for (let u = 0; u < 32; u++) {
      const k = u * 73 + 43
      g.save()
      g.translate(pitch * u, 0)
      g.scale(pitch / 38, pitch / 38)
      if (color) {
        g.fillStyle = color
        g.fillRect(0, 0, 38, 38)
        g.fillStyle = '#160f162e'
        g.fillRect(0, 0, 38, 1)
        g.fillRect(0, 1, 1, 37)
        for (let i = 0; i < 7; i++) {
          const a = 3 + ((k * 13 + i * 47 + i * i * 3) % 31)
          const b = 2 + ((k * 7 + i * 11 + i * i) % 33)
          g.fillStyle = i % 3 === 2 ? '#f9daa219' : '#150d1735'
          g.fillRect(a, b, 1 + (b % 3), 0.65 + (a % 2))
        }
      } else {
        for (let i = 0; i < 7; i++) {
          const x = (k * 11 + i * 17) % 29,
            y = (k * 7 + i * 9) % 35
          g.fillStyle = i % 3 ? '#abe4d62a' : '#0a273d38'
          g.fillRect(x, y, 3 + (x % 8), 0.7 + (i % 2) * 0.6)
        }
      }
      g.restore()
    }
    grain.set(row, strip)
  }
  ctx.drawImage(strip, (seed % 32) * pitch, 0, pitch, pitch, 0, 0, 38, 38)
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
  if (detail.level === OVERVIEW) {
    box(0, 0, 38, reach * 0.52, '#0a081088')
    if (wet) box(0, 0, 38, 2, '#b4f5df89')
    ctx.restore()
    return
  }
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

// Only exposed edges carry a lip and a bank. The top itself comes from
// the local biome atlas, so level neighbours share one continuous surface.
function ledge(side: number, rise: number, seed: number) {
  ctx.save()
  ctx.translate(19, 19)
  ctx.rotate((side * Math.PI) / 2)
  ctx.translate(-19, -19)
  const sunny = side === 0 || side === 3
  const h = (sunny ? 1.6 : side === 2 ? 5 : 3.6) + Math.min(3, Math.max(0, rise - 1)) * (sunny ? 0.45 : 1.25)
  box(0, 0, 38, h, '#453425')
  box(0, 0.8, 38, h - 0.8, side === 2 ? '#745139' : side === 1 ? '#91674a' : '#af8258')
  if (!sunny) {
    box(0, h - 1.1, 38, 1.1, '#291c1a75')
    if (detail.level >= FINE) {
      const u = 4 + (seed % 17)
      box(0, h * 0.42, 38, 0.75, '#48291677')
      box(u, h * 0.42, 3, 1.7, '#43271f80')
      box(u + 3, 0.7, 1.6, 0.85, '#ffdc8b72')
      box(21 + (seed % 10), h * 0.42 + 1, 5, 0.65, '#f0b8777a')
    }
  }
  box(0, h, 38, 1.1, sunny ? '#fcf2b29c' : '#ffeb9c56')
  ctx.restore()
}

function pool(
  w: WorldState,
  c: Column,
  seed: number,
  current: ReturnType<LiquidMotion['sample']>,
  project: ReturnType<typeof projectDevices>,
) {
  const { space: s } = w
  const layer = s.liquids.get(c.liquid)?.layers.at(-1)
  const tint = layer ? layerColor(layer) : '#3ab6d5'
  const depth = c.depth
  ctx.save()
  // Equal winding makes overlapping fronts a union, with no double tint.
  if (current && current.reach < 1) {
    ctx.beginPath()
    const front = 38 * current.reach
    const bow = Math.min(2.5, front * 0.4, (38 - front) * 0.4)
    for (const side of DIRECTIONS) {
      if (!(current.inlets & (1 << side))) continue
      ctx.save()
      ctx.translate(19, 19)
      ctx.rotate((side * Math.PI) / 2)
      ctx.translate(-19, -19)
      ctx.moveTo(0, 0)
      ctx.lineTo(38, 0)
      ctx.lineTo(38, front - bow)
      ctx.quadraticCurveTo(19, front + 3 * bow, 0, front - bow)
      ctx.closePath()
      ctx.restore()
    }
    ctx.clip()
  }
  ctx.globalAlpha = Math.min(1, depth * 2)
  box(0, 0, 38, 38, '#0d373b95')
  ctx.globalAlpha = Math.min(0.91, 0.39 + depth * 0.35) * Math.min(1, Math.sqrt(depth / 0.012))
  box(0, 0, 38, 38, tint)
  // Incandescent material keeps more of its own colour as depth grows.
  // The surface sample also works for mixtures or new liquid definitions.
  const glow = Math.min(1, Math.max(0, ((layer?.temp ?? 0) - 500) / 700))
  ctx.globalAlpha = Math.min(0.76, 0.3 + depth * 0.105) * Math.min(1, depth * 2) * (1 - glow * 0.88)
  box(0, 0, 38, 38, '#052435')
  ctx.restore()
  project(c, tint)
  if (current && current.reach < 1) return
  const coverage = Math.min(1, depth / 0.12)
  ctx.globalAlpha = coverage
  const t = motion.time
  texture(seed, strata.length)
  if (detail.level !== OVERVIEW && seed % 4 === 1) {
    ctx.globalAlpha *= 0.42 + Math.sin(t * 1.2 + seed) * 0.23
    const x = 10 + Math.sin(t * 1.6 + seed) * 2,
      y = 7 + (seed % 18)
    box(x, y, 6, 1.4, '#bcfaff77')
    box(x + 6, y - 1.4, 9, 1.4, '#bcfaff77')
  }
  ctx.globalAlpha = 1
  if (depth < 0.08) return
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

// A roof only blocks the vertical ray in its own column. Building a
// single wall must not turn every undisturbed tile in the viewport into
// a deep query. Structural edits and preview drafts replace the face map.
const covers = new WeakMap<WorldState['space']['panels'], { size: number; columns: Set<number> }>()
function slabColumns(w: WorldState) {
  const panels = w.space.panels
  if (!panels.size) return
  const existing = covers.get(panels)
  if (existing?.size === panels.size) return existing.columns
  const columns = new Set<number>()
  for (const p of panels.values()) if (p.dir >= UP) columns.add(p.cell % AREA)
  covers.set(panels, { size: panels.size, columns })
  return columns
}

export function drawRelief(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  visualDt: number,
  drawFloor: (c: Column) => void,
) {
  const w = displayWorld(),
    level = game.world.level,
    s = w.space
  motion.begin(w, visualDt, game.runtime.speedMult)
  const project = projectDevices(w)
  const fringe = ws.follow ? terracesOf(w).fringe : null
  const slabs = level === 0 ? slabColumns(w) : undefined
  const cols = new Array<Column | undefined>(AREA)
  const get = (x: number, y: number) => {
    const key = y * COLS + x
    let c = cols[key]
    if (!c) {
      c = terrainColumn(w, x, y, ws.follow, ws.reveal, level)
      cols[key] = c
    }
    return c
  }
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const id = cellId(x, y, level)
      if (level < 0 && !ws.follow && solid(w, id)) continue
      if (
        level === 0 &&
        !slabs?.has(id) &&
        !fringe?.has(id) &&
        !s.changed.has(cellId(x, y, -1)) &&
        !s.hydrology?.beds.has(id) &&
        !s.liquids.has(id) &&
        !s.liquids.has(cellId(x, y, 1)) &&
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
      if (!level && !wet && c.drop === undefined && !cap && !bed && c.bed === 0 && !fringe?.has(id)) continue
      const t = ui.tileSize
      const seed = x * 1873 + y * 2137 + x * y * 101
      ctx.save()
      ctx.translate(x * t, y * t)
      ctx.scale(t / 38, t / 38)
      if (c.bed < 0) texture(seed, Math.max(0, Math.min(strata.length - 1, -c.bed - 1)))
      if (cap && (ws.follow || c.bed <= level)) drawFloor(c)
      // Cutting the bed leaves the old liquid in place until gravity runs.
      // Keep that surface visible in a paused stroke without inventing a
      // waterfall or making the detached parcel a physical support.
      const held = !wet && c.drop !== undefined && game.runtime.paused && !s.currents.has(c.drop)
      const flow = held ? undefined : motion.sample(w, id, c)
      if (wet) pool(w, c, seed, flow, project)
      else if (held) pool(w, { ...c, liquid: c.drop! }, seed, undefined, project)
      else project(c)
      if (bed && !wet) drawContents(ctx, s, c.floor, cellVolume(w, c.floor), 2, 3, 34, 32)
      const edge = (side: number, a: number, b: number) => {
        if (a < 0 || b < 0 || a >= COLS || b >= ROWS) return
        const near = get(a, b)
        if (ws.follow && !wet && c.bed > 0 && c.bed > near.top && !cap) ledge(side, c.bed - near.top, seed)
        // A spreading film on a continuous floor casts no terrain shadow.
        if (near.bed === c.bed && !near.cut && (wet || near.liquid >= 0)) return
        if (near.liquid >= 0 && wet && near.depth >= 0.08 && c.depth >= 0.08) {
          // Submerged ledge, drawn only on the deeper side.
          const fall = near.bed - c.bed
          if (fall > 0 && c.depth > 1) {
            ctx.save()
            ctx.globalAlpha = Math.min(1, (c.depth - 1) * 10)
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
      if (ws.follow || !cap || c.bed <= level) {
        edge(3, x - 1, y)
        edge(1, x + 1, y)
        edge(0, x, y - 1)
        edge(2, x, y + 1)
      }
      if (flow && flow.reach >= 1) {
        const layer =
          s.liquids.get(c.drop ?? c.liquid)?.layers.at(-1) ?? s.liquids.get(flow.drop)?.layers.at(-1)
        drawWaves(ctx, flow, seed, Math.min(1, c.depth / 0.08), layer ? layerColor(layer) : '#97e1eb')
      }
      if (level > 0 && c.bed < level) box(0, 0, 38, 38, '#1028374a')
      ctx.restore()
    }
}
