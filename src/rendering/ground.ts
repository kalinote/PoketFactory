import type { WorldState } from '@/core/types/game'
import { mulberry32 } from '@/core/random'
import { detail, OVERVIEW } from './detail'
import { canvasContext } from '@/ui/dom'
import { sprites } from './textures'

type Biome = WorldState['currentBiome']
// Lay down opaque soil once, then draw only the grain in visible cells.
// 64 design units per tile, rasterised directly at the current scale.
// No 48 × 48 bitmap or repeating, upscaled ground texture.
const variants = new Map<number, number[]>()
function grain(seed: number) {
  let values = variants.get(seed)
  if (!values) {
    const rng = mulberry32(seed * 2297)
    values = Array.from({ length: 36 }, () => rng())
    variants.set(seed, values)
  }
  return values
}

// The translucent grain is independent of soil colour, depth and seed.
// Each sheet is bounded (64 variants, at most 4 MiB) and shared by all
// slices. At closer zooms we continue rasterising at the exact scale.
function stipple(c: CanvasRenderingContext2D, u: number, v: number, index: number, far: boolean) {
  const g = grain(index)
  c.fillStyle = '#15272a19'
  for (let i = 0; i < (far ? 12 : 36); i += 3) {
    if (i === (far ? 9 : 24)) c.fillStyle = '#ffe5ac19'
    c.fillRect(u + 2 + 56 * g[i]!, v + 2 + 58 * g[i + 1]!, 1.1 + 4.6 * g[i + 2]!, 1.1 + g[i]!)
  }
}

type Sheet = { canvas: HTMLCanvasElement; side: number; far: boolean }
let atlas: Sheet | undefined, previous: Sheet | undefined
function stipples(far: boolean) {
  const side = detail.pixels
  if (side > 128) return
  if (atlas?.side === side && atlas.far === far) return atlas
  // Reversing a pinch near a detail threshold used to resize the same
  // canvas on every event. Keep two bands and recycle the older backing.
  const old = previous
  previous = atlas
  if (old?.side === side && old.far === far) return (atlas = old)
  const canvas = old?.canvas ?? document.createElement('canvas')
  canvas.width = canvas.height = 8 * side
  const c = canvasContext(canvas)
  c.scale(side / 64, side / 64)
  for (let i = 0; i < 64; i++) stipple(c, (i % 8) * 64, (i >> 3) * 64, i, far)
  return (atlas = { canvas, side, far })
}

export function drawGround(
  c: CanvasRenderingContext2D,
  seed: number,
  biome: Biome,
  dark: boolean,
  t: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  const far = detail.level === OVERVIEW
  const grainSheet = stipples(far)
  c.save()
  c.scale(t / 64, t / 64)
  c.fillStyle = dark ? '#604c41' : biome.floorA
  c.fillRect(x0 * 64, y0 * 64, (x1 - x0 + 1) * 64, (y1 - y0 + 1) * 64)
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const u = x * 64,
        v = y * 64
      const k = Math.imul(x * 719 + y * 4973 + seed, 0x45d9f3b) >>> 0
      if (k & 0x80000000) {
        c.fillStyle = dark ? '#604b3f' : biome.floorB
        c.fillRect(u, v, 64, 64)
      }
      const index = (k >>> 14) % 64
      if (grainSheet) {
        const { canvas, side } = grainSheet
        c.drawImage(canvas, (index % 8) * side, (index >> 3) * side, side, side, u, v, 64, 64)
      } else stipple(c, u, v, index, far)
    }
  if (!far) {
    c.fillStyle = dark ? '#140e1638' : '#14291a22'
    for (let x = x0; x <= x1; x++) c.fillRect(x * 64, y0 * 64, 1.2, (y1 - y0 + 1) * 64)
    for (let y = y0; y <= y1; y++) c.fillRect(x0 * 64, y * 64, (x1 - x0 + 1) * 64, 1.2)
    c.fillStyle = '#ffeec20f'
    for (let y = y0; y <= y1; y++) c.fillRect(x0 * 64, y * 64 + 1.2, (x1 - x0 + 1) * 64, 0.8)
  }
  c.restore()
}

export function grass(seed: number) {
  return sprites.get('grass/' + seed, detail, 64, (c) => {
    const rng = mulberry32(seed * 957)
    const u = 14 + rng() * 30,
      v = 20 + rng() * 31
    for (let i = 0; i < 3; i++) {
      const x = u + i * 5 + rng() * 2,
        y = v + rng() * 6,
        h = 3 + rng() * 7
      c.fillStyle = '#253a2970'
      c.beginPath()
      c.ellipse(x + 2, y, 4, 1.7, -0.16, 0, Math.PI * 2)
      c.fill()
      c.beginPath()
      c.moveTo(x - 1.4, y)
      c.lineTo(x - 2, y - h * 0.7)
      c.lineTo(x + 2, y - h)
      c.lineTo(x + 1.4, y)
      c.fillStyle = '#405c36'
      c.fill()
      c.fillStyle = i === 1 ? '#bbba74' : '#94ac65'
      c.beginPath()
      c.moveTo(x - 2, y - h * 0.7)
      c.lineTo(x + 2, y - h)
      c.lineTo(x + 1, y - h * 0.45)
      c.lineTo(x - 1, y - h * 0.3)
      c.fill()
    }
  })
}
export function cutEarth(variant: number) {
  return sprites.get('cut/' + variant, detail, 64, (c) => {
    c.fillStyle = '#695141'
    c.fillRect(1, 1, 63, 63)
    c.fillStyle = '#886b51'
    c.fillRect(1, 1, 63, 4)
    c.fillStyle = '#45352c75'
    c.fillRect(1, 54 - variant, 63, 7)
    const rng = mulberry32(variant * 2371)
    for (let i = 0; i < 9; i++) {
      c.fillStyle = i % 2 ? '#9e795a9c' : '#42322b70'
      c.fillRect(3 + rng() * 48, 8 + rng() * 42, 3 + rng() * 8, 1 + rng() * 3)
    }
  })
}
