import type { Face, Panel, Plate } from '@/core/types/space'
import type { visibleFaces } from '@/world/space/sections'
import { detail, FINE, OVERVIEW } from './detail'
import type { WorldState } from '@/core/types/game'
import { terrainColumn } from '@/world/space/surface'
import { COLS, ROWS } from '@/data/balance'
import { DOWN, UP, heightOf } from '@/world/space/geometry'
import { ui } from '@/ui/state'
import { ctx } from './surface'

// Finish colours are visual only. Roof courses run continuously across
// adjoining sheets. Cut walls retain the colour of their core material.
const finishes: Record<Plate, { face: string; light: string; roof: string; lip: string; seam: string }> = {
  iron: { face: '#d6d3c6', light: '#fff9e6', roof: '#b75e43', lip: '#e18b64', seam: '#803f32' },
  copper: { face: '#da9466', light: '#ffc798', roof: '#c77a44', lip: '#efaa70', seam: '#89482e' },
  insulated: { face: '#e1c893', light: '#ffebbb', roof: '#b28a50', lip: '#e0b97d', seam: '#725536' },
}
const half = 8
type Faces = ReturnType<typeof visibleFaces>
function rect(x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color
  ctx.fillRect(x, y, w, h)
}

export function roof(p: Panel) {
  const f = finishes[p.material]
  rect(-19, -19, 38.5, 38.5, f.roof)
  if (detail.level === OVERVIEW) {
    rect(-19, 16, 38, 3, f.seam)
    return
  }
  // One overlap per sheet, with two lighter folds between courses.
  rect(-19, -19, 38, 1.5, f.lip)
  rect(-19, -17.5, 38, 4, '#ffdeb02e')
  rect(-19, -13.5, 38, 1.5, '#391a2044')
  rect(-19, 6, 38, 1.5, '#391a2057')
  rect(-19, 7.5, 38, 1, '#ffcf9a32')
  rect(-19, 16, 38, 3, f.seam)
  rect(17, -19, 2, 38, '#3816184a')
  if (detail.level >= FINE) {
    rect(-19, -18, 1, 34, '#ffd99f50')
    rect(-19, 12, 36, 3, '#561d1828')
    for (const x of [-15, 12]) {
      rect(x, -16, 2, 2, f.seam)
      rect(x, -16, 1.4, 1, f.light)
    }
  }
}

// Wall centres sit on shared grid lines, leaving the cell centre free
// for inspection. Keeping the drawing axes fixed also keeps the light
// direction identical regardless of which side owns the panel.
export function wall(p: Panel, side: Face) {
  const vertical = side % 2 === 1
  const x = side === 1 ? 19 - half : side === 3 ? -19 - half : -19
  const y = side === 0 ? -19 - half : side === 2 ? 19 - half : -19
  const w = vertical ? 2 * half : 38,
    h = vertical ? 38 : 2 * half
  block(p, x, y, w, h)
}

function block(p: Panel, x: number, y: number, w: number, h: number) {
  const f = finishes[p.material]
  rect(x, y, w, h, '#89877d')
  rect(x, y, w - 1, h - 1, f.light)
  rect(x + 1.5, y + 1.5, w - 3, h - 3, f.face)
  rect(x + 3, y + 3, w - 6, h - 6, '#50483c4a')
  rect(x + 4, y + 4, w - 8, h - 8, '#fffbe78a')
  if (detail.level >= FINE) {
    rect(x + 4, y + 4, w - 8, 1, '#fffbea85')
    rect(x + w - 3, y + 3, 1, h - 6, '#37322561')
  }
  if (p.temp > 85) rect(x + 5, y + 5, w - 10, h - 10, p.temp > 250 ? '#f47745' : '#f9c365')
}

// Fill only true right-angle joints. A lone wall ends at the grid line.
export function corners(faces: Faces) {
  const ends = new Map<number, Panel>()
  const joints = new Map<number, Panel>()
  const stride = COLS + 1
  for (const { panel, x, y, side } of faces) {
    if (side >= UP) continue
    const first = (y + Number(side === 2)) * stride + x + Number(side === 1)
    for (const key of [first, first + (side % 2 ? stride : 1)]) {
      const other = ends.get(key)
      if (other && other.dir % 2 !== side % 2) joints.set(key, side % 2 ? other : panel)
      ends.set(key, panel)
    }
  }
  return Array.from(joints, ([key, panel]) => ({
    x: (key % stride) * 38 - half,
    y: Math.floor(key / stride) * 38 - half,
    panel,
  }))
}
type Joints = ReturnType<typeof corners>

export function drawCorners(joints: Joints) {
  if (!joints.length) return
  ctx.save()
  ctx.scale(ui.tileSize / 38, ui.tileSize / 38)
  for (const { x, y, panel } of joints) block(panel, x, y, 2 * half, 2 * half)
  ctx.restore()
}

interface Caster {
  x: number
  y: number
  width: number
  height: number
  scale: number
}
const bands = [
  [13, 14, '#0b191538'],
  [9, 10, '#09151750'],
  [3, 4, '#1011194a'],
] as const
let shadow: { casters: Caster[]; paths: Path2D[] } | undefined

// Reuse only the geometry. Receiver heights, the slice and terrain can
// all change between frames. Compare every projected footprint before
// reusing it, and keep at most one viewport of paths. Canvas filling
// implicitly closes each polygon, even across disjoint subpaths.
function shadowPaths(casters: Caster[]) {
  const prev = shadow
  if (
    prev &&
    prev.casters.length === casters.length &&
    casters.every((v, i) => {
      const a = prev.casters[i]!
      return v.x === a.x && v.y === a.y && v.width === a.width && v.height === a.height && v.scale === a.scale
    })
  )
    return prev.paths
  const paths = bands.map(([dx, dy]) => {
    const path = new Path2D()
    for (const { x, y, width, height, scale } of casters) {
      if (!scale) continue
      const u = dx * scale,
        v = dy * scale
      // Sweep from the footprint to keep thin walls attached to their shadows.
      path.moveTo(x, y)
      path.lineTo(x + width, y)
      path.lineTo(x + width + u, y + v)
      path.lineTo(x + width + u, y + height + v)
      path.lineTo(x + u, y + height + v)
      path.lineTo(x, y + height)
    }
    return path
  })
  shadow = { casters, paths }
  return paths
}

// Fill the union once per shadow band, before any machinery is drawn.
// Overlapping walls and roofs must not leave a dark grid of extra shadows.
export function castShadows(w: WorldState, follow: boolean, faces: Faces, joints: Joints) {
  if (!faces.length) return
  const casters: Caster[] = []
  const reach = (panel: Panel, x: number, y: number) => {
    const top = heightOf(panel.cell) + (panel.dir === DOWN ? 0 : 1)
    // Sample the receiving surface towards the south-east. At the map
    // boundary assume level ground. Limit the penumbra to the culling margin.
    if (x >= COLS || y >= ROWS) return 1
    const floor = terrainColumn(w, x, y, follow, true).top
    return Math.min(2, Math.max(0, top - floor))
  }
  for (const { x, y, side, panel } of faces) {
    if (side === DOWN) continue
    const vertical = side % 2 === 1,
      horizontal = side === 0 || side === 2
    casters.push({
      x: x * 38 + (vertical ? (side === 1 ? 38 : 0) - half : 0),
      y: y * 38 + (horizontal ? (side === 2 ? 38 : 0) - half : 0),
      width: vertical ? 2 * half : 38,
      height: horizontal ? 2 * half : 38,
      scale: reach(panel, x + Number(side === 1 || side === UP), y + Number(side === 2 || side === UP)),
    })
  }
  for (const j of joints)
    casters.push({
      x: j.x,
      y: j.y,
      width: 2 * half,
      height: 2 * half,
      scale: reach(j.panel, (j.x + half) / 38, (j.y + half) / 38),
    })
  ctx.save()
  ctx.scale(ui.tileSize / 38, ui.tileSize / 38)
  const paths = shadowPaths(casters)
  for (const [i, [dx, , color]] of bands.entries()) {
    if (detail.level === OVERVIEW && dx === 3) continue
    ctx.fillStyle = color
    ctx.fill(paths[i]!)
  }
  ctx.restore()
}
