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
function chunk(
  c: Paint,
  f: Finish,
  level: number,
  x: number,
  y: number,
  size: number,
  seed: number,
  embedded = false,
) {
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
    crown.push(
      embedded
        ? [u * (0.48 + scale * 0.49) - 0.035, v * (0.43 + scale * 0.51) - 0.09]
        : [u * scale - 0.08, v * scale - 0.19],
    )
  }
  c.save()
  c.translate(x, y)
  c.scale(size, size)
  c.lineJoin = 'round'
  c.lineCap = 'round'
  if (!embedded && level !== OVERVIEW) {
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
  c.lineWidth = embedded ? 0.055 : 0.13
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
function crystal(
  c: Paint,
  f: Finish,
  level: number,
  x: number,
  y: number,
  size: number,
  seed: number,
  embedded = false,
) {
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
  if (!embedded) {
    c.save()
    c.translate(0.16, 0.18)
    face(c, '#12132075', top, right, lowR, base, lowL, left)
    c.restore()
  }
  face(c, f.edge, top, right, lowR, base, lowL, left)
  c.strokeStyle = f.edge
  c.lineWidth = embedded ? 0.07 : 0.16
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

interface Piece {
  x: number
  y: number
  r: number
  seed: number
}

function chip(c: Paint, x: number, y: number, r: number) {
  face(
    c,
    '#443427ae',
    [x - r, y],
    [x - r * 0.32, y - r * 0.61],
    [x + r, y - r * 0.25],
    [x + r * 0.7, y + r * 0.43],
    [x - r * 0.47, y + r * 0.53],
  )
  face(
    c,
    '#bba47eac',
    [x - r, y],
    [x - r * 0.32, y - r * 0.61],
    [x + r, y - r * 0.25],
    [x + r * 0.17, y + r * 0.05],
  )
}

// The rock surrounding each exposed face picks up the local ground colour.
// Reserve the finest cracks and gravel for the larger, legible pieces.
function strata(c: Paint, level: number, seed: number, radius: number) {
  const fine = level >= FINE && radius >= 12
  const rng = mulberry32(seed * 1237)
  const inner: Point[] = [],
    rim: Point[] = []
  for (let i = 0; i < 14; i++) {
    const a = ((i + 0.5 * rng()) * Math.PI) / 7
    const u = Math.cos(a),
      v = Math.sin(a) * 0.71
    const r = 0.98 + rng() * 0.35
    rim.push([r * u, r * v + 0.04])
    inner.push([u * 0.92, v * 0.8 + 0.04])
  }
  if (fine) {
    const dust = mulberry32(seed + 342)
    for (let i = 0; i < rim.length; i += 2) {
      const [u, v] = rim[i]!
      const [x, y] = rim[(i + 1) % rim.length]!
      const k = 1.1 + dust() * 0.25
      face(c, '#81513256', [u * 0.85, v * 0.86], [u * k, v * k], [x * 1.07, y * 1.07], [x * 0.8, y * 0.8])
      chip(c, u * (k - 0.06), v * (k - 0.06), 0.045 + dust() * 0.065)
      if (i % 4 === 0)
        line(
          c,
          '#32291e79',
          0.033,
          [x * 1.29, y * 1.27],
          [x * 1.17 - 0.04, y * 1.16 + 0.056],
          [x * 0.91, y * 0.92],
        )
    }
  }
  face(c, '#81553777', ...rim)
  face(c, '#493b33c7', ...inner)
  if (level === OVERVIEW || radius < 9) return
  for (let i = 0; i < rim.length; i++) {
    const j = (i + 1) % rim.length
    const a = rim[i]!,
      b = rim[j]!,
      d = inner[i]!,
      e = inner[j]!
    const lit = a[0] * 0.5 + a[1] > 0
    face(c, lit ? '#a68b6977' : '#51402ea5', a, b, e, d)
    face(c, rng() > 0.6 ? '#795d40a1' : '#47332881', a, e, d)
    if (fine && i % 2 === 0) {
      if (i % 3 === 0) line(c, '#32291ec7', 0.042, a, d, [d[0] * 0.8, d[1] * 0.67])
      if (i % 4 === 0) line(c, lit ? '#ffdda46d' : '#231f1a87', 0.04, a, b)
      const u = a[0] * 0.95,
        v = a[1] * 0.95
      chip(c, u, v, 0.05 + rng() * 0.13)
    }
  }
}

function soilLip(c: Paint, rim: Point[], slope: number, h: number, rng: () => number, fine: boolean) {
  const dirt = c.createLinearGradient(0, h - 0.31, -slope * 0.32, h)
  dirt.addColorStop(0, '#52311f00')
  dirt.addColorStop(1, '#4f3428bd')
  path(c, [[-0.89, -0.2 - slope], ...rim, [0.89, -0.2 + slope]])
  c.fillStyle = dirt
  c.fill()
  const foot = rim.slice(1, -1)
  line(c, '#211c1ab0', 0.069, ...foot)
  for (let i = 0; i < foot.length - 1; i++) {
    const [u, v] = foot[i]!
    const [a, b] = foot[i + 1]!
    const r = 0.08 + rng() * 0.15
    face(
      c,
      i % 2 ? '#826449af' : '#644e3dd4',
      [u, v + 0.035],
      [a, b + 0.035],
      [a - r, b + r],
      [u + r * 0.36, v + r * 0.8],
    )
    if (fine) {
      chip(c, u + 0.08, v + 0.04, 0.07 + rng() * 0.115)
      chip(c, u + 0.25, v + r * 0.94, 0.038 + rng() * 0.065)
    }
  }
}

// The earth under neighbouring fragments meets before we draw any of
// the exposed faces. The broken ground line clips the lower portion of
// each face without rotating along with a crystal's cleavage.
function vein(c: Paint, f: Finish, level: number, pieces: Piece[]) {
  const draw = f.shape === 'galena' ? crystal : chunk
  for (const { x, y, r, seed } of pieces) {
    c.save()
    c.translate(x, y)
    c.scale(r, r)
    strata(c, level, seed, r)
    c.restore()
  }
  for (const { x, y, r, seed } of pieces) {
    const rng = mulberry32(seed * 19 + 67)
    const slope = (rng() - 0.5) * 0.8
    const h = (f.shape === 'coal' ? 0.1 : 0.16) + rng() * 0.22
    const rim: Point[] = []
    for (let i = 0; i < 7; i++) {
      const u = (i - 3) * 0.34
      rim.push([u, h + u * slope + (rng() - 0.5) * 0.3])
    }
    c.save()
    c.translate(x, y)
    c.save()
    path(c, [
      [-1.4 * r, -1.3 * r],
      [-1.4 * r, 0.8 * r],
      ...rim.map(([u, v]): Point => [u * r, v * r]),
      [1.4 * r, 0.8 * r],
      [1.4 * r, -1.3 * r],
    ])
    c.clip()
    c.scale(1.08, 0.93)
    draw(c, f, level, 0, 0, r, seed, true)
    c.restore()
    if (level !== OVERVIEW) {
      c.scale(r, r)
      soilLip(c, rim, slope, h, rng, level >= FINE && r >= 10)
    }
    c.restore()
  }
}

function cluster(c: Paint, f: Finish, level: number, variant: number) {
  const rng = mulberry32(variant * 317 + 47)
  const rock = f.shape === 'rock'
  const spread = rock ? 6 : 9
  const cx = 31 + (rng() - 0.5) * spread,
    cy = 31 + (rng() - 0.5) * spread
  const angle = variant * 2.4
  const pieces = [{ x: cx, y: cy, r: rock ? 24 : 16 + rng() * 5 }]
  const count = rock ? 2 : f.shape === 'coal' ? 5 : 3 + (variant % 2)
  for (let i = 0; i < count; i++) {
    const a = angle + ((i + rng() * 0.42) * Math.PI * 2) / count
    const r = rock ? 4 + rng() * 3 : 6.4 + rng() * 7
    const distance = rock ? 24 : 15 + rng() * 4
    const limit = (v: number) =>
      rock ? Math.max(r + 2, Math.min(62 - r * 1.21, v)) : Math.max(r * 1.38, Math.min(64 - r * 1.38, v))
    pieces.push({ x: limit(cx + distance * Math.cos(a)), y: limit(cy + distance * Math.sin(a) * 0.93), r })
  }
  if (rock && level !== OVERVIEW) {
    const shade = c.createRadialGradient(32, 34, 8, 32, 34, 30)
    shade.addColorStop(0, '#1017186b')
    shade.addColorStop(0.6, '#18221837')
    shade.addColorStop(1, '#12182000')
    c.fillStyle = shade
    c.fillRect(0, 0, 64, 64)
  }
  if (rock && level >= FINE) {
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
  const visible = pieces
    .map((p, i) => ({ ...p, seed: variant * 81 + i * 15 + 38 }))
    .filter((p) => level !== OVERVIEW || p.r >= 9)
  if (rock) {
    for (const { x, y, r, seed } of visible) chunk(c, f, level, x, y, r, seed)
  } else vein(c, f, level, visible)
}

// Each common edge belongs to one cell. This spans the entire join in
// a single draw, including across tile boundaries at fractional zoom.
function seam(c: Paint, f: Finish, level: number, vertical: boolean, variant: number) {
  const rng = mulberry32(variant * 93 + (vertical ? 109 : 854))
  const at = (u: number, v: number): Point => (vertical ? [v, u] : [u, v])
  // Taper the band of soil into the fragmented surface of each endpoint.
  const outer: Point[] = [at(4, 32)],
    inner: Point[] = [at(6, 32)]
  for (let i = 1; i <= 6; i++) {
    const u = 5 + i * 7.7
    const left = 13 + rng() * 12,
      right = 39 + rng() * 13
    outer.push(at(u, left))
    outer.unshift(at(u, right))
    inner.push(at(u, left + 3))
    inner.unshift(at(u, right - 3))
  }
  face(c, '#71573c60', ...outer, at(58, 32))
  face(c, '#54413198', ...inner, at(56, 32))
  if (level === OVERVIEW) {
    face(c, f.face, at(8, 32), at(32, 20), at(52, 34), at(36, 43))
    return
  }
  const pieces: Piece[] = []
  for (let i = 0; i < 4; i++) {
    const [x, y] = at(19 + i * 7 + rng() * 6, 19 + (i % 2) * 10 + rng() * 12)
    pieces.push({ x, y, r: 6 + rng() * 7, seed: variant * 24 + i })
  }
  pieces.sort((a, b) => a.y - b.y)
  vein(c, f, level, pieces)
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
    vein(c, f, level, [
      { x: 21, y: 21, r: 14, seed: 833 },
      { x: 43, y: 26, r: 12, seed: 922 },
      { x: 34, y: 39, r: 15, seed: 44 },
      { x: 18, y: 42, r: 9, seed: 21 },
    ])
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
