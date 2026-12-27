import type { WorldState } from '@/core/types/game'
import { mulberry32 } from '@/core/random'
import { detail, CLOSE, FINE, OVERVIEW } from './detail'
import { sprites } from './textures'

type Paint = CanvasRenderingContext2D
type Point = [number, number]
type Stone = 'iron' | 'copper' | 'galena' | 'coal' | 'rock'
type Finish = {
  shape: Stone
  edge: string
  shade: string
  face: string
  top: string
  glint: string
  inclusion: string
}
const iron: Finish = {
  shape: 'iron',
  edge: '#182334',
  shade: '#34475d',
  face: '#5986b4',
  top: '#87bbec',
  glint: '#d6efff',
  inclusion: '#b47046',
}
const minerals: Record<string, Finish> = {
  iron_ore: iron,
  copper_ore: {
    shape: 'copper',
    edge: '#47281f',
    shade: '#874528',
    face: '#d5753d',
    top: '#ffad63',
    glint: '#ffe1a2',
    inclusion: '#56c3a4',
  },
  galena_ore: {
    shape: 'galena',
    edge: '#292038',
    shade: '#54406c',
    face: '#9474bf',
    top: '#c6aff3',
    glint: '#f1eaff',
    inclusion: '#b8c5e2',
  },
  coal: {
    shape: 'coal',
    edge: '#10131d',
    shade: '#1c2230',
    face: '#303849',
    top: '#556275',
    glint: '#a6b2be',
    inclusion: '#1b1f2c',
  },
}

function path(c: Paint, points: Point[]) {
  c.beginPath()
  for (const [x, y] of points) c.lineTo(x, y)
}
function face(c: Paint, color: string, ...points: Point[]) {
  path(c, points)
  c.closePath()
  c.fillStyle = color
  c.fill()
}
function line(c: Paint, color: string, width: number, ...points: Point[]) {
  path(c, points)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}

// Vary the silhouette, never the sun. In screen coordinates both the
// key light and the bright rim of every exposed ledge face north-west.
function chunk(c: Paint, f: Finish, level: number, x: number, y: number, size: number, seed: number) {
  const rng = mulberry32(seed)
  const coal = f.shape === 'coal'
  const rock = f.shape === 'rock'
  const near = level >= FINE && size > 14
  const count = f.shape === 'copper' ? 9 : coal ? 6 : 7
  const phase = rng() * 2
  const tilt = (rng() - 0.5) * (coal ? 1.35 : 0.65)
  const silhouette: Point[] = []
  const crown: Point[] = []
  for (let i = 0; i < count; i++) {
    const a = phase + ((i + rng() * 0.35) * Math.PI * 2) / count
    const r = (f.shape === 'copper' && i % 2 ? 0.61 : 0.76) + rng() * 0.24
    const v = Math.sin(a) * r * (coal ? 0.62 : 0.85)
    const u = Math.cos(a) * r + v * tilt
    silhouette.push([u, v])
    const scale = rock ? 0.61 + rng() * 0.17 : 0.38 + rng() * 0.32
    crown.push([u * scale - 0.08, v * scale - 0.19])
  }
  c.save()
  c.translate(x, y)
  c.scale(size, size)
  c.lineJoin = 'round'
  c.lineCap = 'round'
  if (level !== OVERVIEW) {
    c.save()
    c.translate(0.08, 0.13)
    face(c, '#11182072', ...silhouette)
    if (near) {
      c.translate(0.09, 0.11)
      face(c, '#11182046', ...silhouette)
    }
    c.restore()
  }
  face(c, f.shade, ...silhouette)
  c.lineWidth = 0.13
  c.strokeStyle = f.edge
  c.stroke()
  if (level === OVERVIEW || size < 8) {
    face(c, f.face, ...silhouette.map(([u, v]): Point => [u * 0.86 - 0.08, v * 0.77 - 0.14]))
    face(c, f.top, ...crown)
    c.restore()
    return
  }
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count
    const a = silhouette[i]!,
      b = silhouette[j]!,
      u = crown[i]!,
      v = crown[j]!
    const light = -(a[0] + b[0]) * 0.45 - (a[1] + b[1]) * 0.7
    face(c, light > 0.63 ? f.top : light > -0.08 ? f.face : light > -0.78 ? f.shade : f.edge, a, b, v, u)
    if (near && i % 2 === 1) face(c, light > 0 ? '#fff6e62a' : '#09122144', a, v, u)
    if (light > 0.32) line(c, f.glint + 'b8', 0.057, a, b)
  }
  face(c, f.top, ...crown)
  if (near) {
    const gleam = c.createLinearGradient(-0.55, -0.57, 0.48, 0.21)
    gleam.addColorStop(0, rock ? '#fff5b834' : '#fff6db4d')
    gleam.addColorStop(0.5, '#fff6db00')
    gleam.addColorStop(1, '#0a101c3d')
    c.fillStyle = gleam
    c.fill()
  }
  face(c, f.glint + '62', crown[0]!, crown[1]!, crown[2]!, [-0.08, -0.18])
  line(c, f.glint + 'b0', 0.055, crown[3]!, crown[4]!)
  if (near) {
    c.save()
    path(c, crown)
    c.clip()
    c.translate((rng() - 0.5) * 0.28, (rng() - 0.5) * 0.22)
    c.rotate((rng() - 0.5) * 2.35)
    const a: Point = [-0.88, -0.12 + tilt * 0.36]
    const b: Point = [-0.17, -0.43 + rng() * 0.29]
    const d: Point = [0.08, -0.22]
    const e: Point = [0.8, -0.52 - rng() * 0.17]
    line(c, f.edge + 'b0', 0.038, a, b, d, e)
    if (coal || rock) {
      line(c, f.glint + '95', 0.018, [-0.31, b[1] + 0.08], [-0.17, b[1] + 0.033], [0.08, -0.18])
      line(c, f.edge + 'c4', 0.027, b, [-0.08, -0.07], [-0.2, 0.39])
      if (coal)
        for (let i = 0; i < 3; i++)
          line(c, f.glint + '75', 0.03, [0.05 + i * 0.1, 0.07], [0.23 + i * 0.1, -0.1])
    } else {
      const thickness = f.shape === 'copper' ? 0.16 : 0.085
      face(c, f.inclusion, a, b, d, [0.33, -0.37], [0.04, -0.22 + thickness], [-0.19, b[1] + thickness])
      if (level === CLOSE) {
        face(c, f.inclusion, [0.13, 0.08], [0.19, -0.01], [0.3, -0.06], [0.26, 0.15])
        face(c, f.inclusion + 'cf', [-0.29, 0.02], [-0.08, 0.15], [-0.15, 0.21], [-0.35, 0.12])
      }
      if (f.shape === 'copper')
        face(c, '#a8efd0', [-0.33, b[1] + 0.06], b, [-0.12, b[1] + 0.11], [-0.24, b[1] + 0.14])
    }
    if (level === CLOSE) {
      for (let i = 0; i < (rock ? 25 : 10); i++) {
        const u = rng() * 1.3 - 0.73,
          v = rng() - 0.72
        c.fillStyle = i % 3 ? f.shade + '7a' : f.glint + 'b0'
        c.fillRect(u, v, 0.04 + rng() * 0.06, 0.03 + rng() * 0.03)
      }
    }
    c.restore()
  }
  c.restore()
}

// Galena cleaves in stepped, almost cubic crystals.
function crystal(c: Paint, f: Finish, level: number, x: number, y: number, size: number, seed: number) {
  const rng = mulberry32(seed * 1153)
  const k = 0.3 + rng() * 0.29
  const top: Point = [0, -1],
    left: Point = [-0.87, -0.55],
    right: Point = [0.87, -k],
    mid: Point = [0, 0.45 - k],
    base: Point = [0, 1],
    lowL: Point = [-0.87, 0.49],
    lowR: Point = [0.87, 0.45]
  c.save()
  c.translate(x, y)
  c.scale(size, size)
  // Small rotations preserve the stepped cleavage of the lead sulphide.
  c.rotate((rng() - 0.5) * 0.72)
  c.scale(0.8 + 0.18 * rng(), 0.69 + 0.27 * rng())
  c.lineJoin = 'round'
  c.save()
  c.translate(0.16, 0.18)
  face(c, '#12132075', top, right, lowR, base, lowL, left)
  c.restore()
  face(c, f.edge, top, right, lowR, base, lowL, left)
  c.strokeStyle = f.edge
  c.lineWidth = 0.16
  c.stroke()
  face(c, f.face, left, mid, base, lowL)
  face(c, f.shade, mid, right, lowR, base)
  face(c, f.top, top, right, mid, left)
  line(c, f.glint, 0.08, left, top, right)
  if (level !== OVERVIEW) {
    line(c, f.glint + 'cd', 0.055, left, mid, base)
    face(c, f.inclusion + '92', [-0.72, -0.46], [0, -0.83], [0.42, -0.54], [-0.24, -0.18])
    line(c, f.edge + '82', 0.055, [0.17, 0.53], [0.68, 0.24])
  }
  if (level >= FINE && size > 11) {
    face(
      c,
      f.shade + 'b0',
      [-0.5, -0.35],
      [-0.23, -0.56],
      [-0.09, -0.47],
      [0.27, -0.67],
      [0.03, -0.41],
      [-0.19, -0.46],
    )
    line(c, f.glint, 0.052, [-0.66, -0.52], [-0.1, -0.79], [0.36, -0.51])
    line(c, f.shade, 0.038, [-0.7, -0.19], [-0.3, 0.05], [-0.3, 0.48])
    line(c, f.top, 0.04, [-0.74, -0.15], [-0.35, 0.1], [-0.35, 0.41])
    if (level === CLOSE)
      for (let i = 0; i < 4; i++)
        line(c, f.glint + '65', 0.025, [0.2, 0.2 + i * 0.073], [0.77, -0.09 + i * 0.073])
  }
  c.restore()
}

function cluster(c: Paint, f: Finish, level: number, variant: number) {
  const rng = mulberry32(variant * 317 + 47)
  const rock = f.shape === 'rock'
  const draw = f.shape === 'galena' ? crystal : chunk
  const spread = rock ? 6 : 12
  const cx = 31 + (rng() - 0.5) * spread,
    cy = 31 + (rng() - 0.5) * spread
  const angle = variant * 2.4
  const pieces = [{ x: cx, y: cy, r: rock ? 24 : 16 + rng() * 5 }]
  const count = rock ? 2 : f.shape === 'coal' ? 5 : 3 + (variant % 2)
  for (let i = 0; i < count; i++) {
    const a = angle + ((i + rng() * 0.42) * Math.PI * 2) / count
    const r = rock ? 4 + rng() * 3 : 6.4 + rng() * 7
    const distance = rock ? 24 : 17.5 + rng() * 5
    const limit = (v: number) => Math.max(r + 2, Math.min(62 - r * 1.21, v))
    pieces.push({ x: limit(cx + distance * Math.cos(a)), y: limit(cy + distance * Math.sin(a) * 0.93), r })
  }
  if (level !== OVERVIEW) {
    const shade = c.createRadialGradient(32, 34, 8, 32, 34, 30)
    shade.addColorStop(0, '#1017186b')
    shade.addColorStop(0.6, '#18221837')
    shade.addColorStop(1, '#12182000')
    c.fillStyle = shade
    c.fillRect(0, 0, 64, 64)
  }
  if (level >= FINE) {
    for (let i = 0; i < 8; i++) {
      const a = rng() * Math.PI * 2,
        u = 32 + Math.cos(a) * (17 + rng() * 12),
        v = 32 + Math.sin(a) * (16 + rng() * 13)
      face(
        c,
        i % 3 ? f.shade + 'ca' : f.top + 'e0',
        [u - 1.6, v],
        [u, v - 1.2],
        [u + 1 + rng(), v],
        [u, v + 1.6],
      )
    }
  }
  pieces.sort((a, b) => a.y - b.y)
  for (const [i, p] of pieces.entries()) {
    if (level === OVERVIEW && p.r < 9) continue
    draw(c, f, level, p.x, p.y, p.r, variant * 81 + i * 15 + 38)
  }
}

// Each common edge belongs to one cell. This spans the entire join in
// a single draw, including across tile boundaries at fractional zoom.
function seam(c: Paint, f: Finish, level: number, vertical: boolean, variant: number) {
  const rng = mulberry32(variant * 93 + (vertical ? 109 : 854))
  const at = (u: number, v: number): Point => (vertical ? [v, u] : [u, v])
  const left: Point[] = [],
    right: Point[] = []
  for (let i = 0; i < 8; i++) {
    const u = 5 + i * 7.7
    left.push(at(u, 13 + rng() * 12))
    right.unshift(at(u, 39 + rng() * 13))
  }
  face(c, f.edge + '57', at(4, 32), ...left.slice(1, -1), at(58, 32), ...right.slice(1, -1))
  if (level === OVERVIEW) {
    face(c, f.face, at(8, 32), at(32, 20), at(52, 34), at(36, 43))
    return
  }
  const draw = f.shape === 'galena' ? crystal : chunk
  for (let i = 0; i < 5; i++) {
    const [x, y] = at(16 + i * 8, 21 + (i % 2) * 13 + rng() * 8)
    const size = 7.7 + rng() * 4.5
    draw(c, f, level, x, y, size, variant * 24 + i)
  }
}

export function outcrop(kind: string, variant: number, biome: WorldState['currentBiome']) {
  const rock = kind === 'rock'
  return sprites.get(rock ? 'rock/' + biome.name + variant : kind + '/' + variant, detail, 64, (c, level) => {
    const finish: Finish = rock
      ? {
          shape: 'rock',
          edge: '#23272b',
          shade: biome.rock,
          face: biome.rockHi,
          top: biome.rockHi,
          glint: '#d5d4c3',
          inclusion: '#56604c',
        }
      : (minerals[kind] ?? iron)
    cluster(c, finish, level, variant)
  })
}
export function oreSeam(ore: string, vertical: boolean, variant: number) {
  return sprites.get(ore + '/seam/' + vertical + variant, detail, 64, (c, level) =>
    seam(c, minerals[ore] ?? iron, level, vertical, variant),
  )
}

export function junction(ore: string) {
  return sprites.get(ore + '/junction', detail, 64, (c, level) => {
    const f = minerals[ore] ?? iron
    if (level === OVERVIEW) {
      face(c, f.shade, [1, 9], [55, 0], [62, 52], [8, 62])
      face(c, f.face, [6, 21], [31, 12], [49, 37], [21, 45])
      face(c, f.top, [8, 21], [31, 12], [19, 26])
      return
    }
    face(c, f.edge + 'cd', [0, 8], [58, 0], [63, 54], [5, 62])
    const draw = f.shape === 'galena' ? crystal : chunk
    draw(c, f, level, 21, 21, 14, 833)
    draw(c, f, level, 43, 26, 12, 922)
    draw(c, f, level, 34, 39, 15, 44)
    draw(c, f, level, 18, 42, 9, 21)
  })
}

// A belt carries a single fragment of the matching deposit. Mixtures
// and manufactured products still use their material-specific colours.
export function mineralPiece(ore: string) {
  const f = minerals[ore]
  if (!f) return
  const quality = { level: detail.level, pixels: Math.max(32, detail.pixels / 2) }
  return sprites.get('cargo/' + ore, quality, 64, (c, level) => {
    const draw = f.shape === 'galena' ? crystal : chunk
    draw(c, f, level, 31, 31, 26, 38)
  })
}
