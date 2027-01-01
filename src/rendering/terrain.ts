import { hashSeed, mulberry32 } from '@/core/random'
import { outcrop, oreSeam, junction } from './deposits'
import { backdrop } from './backdrop'
import { cutEarth, drawGround, grass } from './ground'
import { detail, OVERVIEW } from './detail'
import { skyLevel, terracesOf } from '@/world/space/surface'
import { workshop } from '@/ui/space/state'
import { game } from '@/app/session'
import { COLS, HUB_SIZE, ROWS } from '@/data/balance'
import { ctx } from '@/rendering/surface'
import { ui } from '@/ui/state'
import { getObstacle, getOre } from '@/world/grid'

interface Feature {
  pos: number
  x: number
  y: number
  kind: string
  variant: number
  ore: boolean
}
const features = new Array<Feature | undefined>(COLS * ROWS)
const indexed = new Uint8Array(COLS * ROWS)
let seed = 0
let lastSlice: number | undefined
let terrain: typeof game.world.space | undefined

// Index only the decorations. A terrain edit replaces its entry, and both
// adjoining seams see the change without rebaking any neighbouring images.
function refreshCell(position: number) {
  const x = position % COLS,
    y = Math.floor(position / COLS)
  const obs = getObstacle(game, x, y)
  const rng = mulberry32(seed ^ ((position + 1) * 7919))
  // Disjoint parity on cardinal neighbours prevents visible adjacent clones.
  const variant = Math.floor(rng() * 4) * 2 + ((x + y) & 1)
  const rock = obs === 'rock' && !(workshop.follow && skyLevel(game.world, x, y) > 0)
  const earth = obs === 'earth' && !workshop.follow
  const ore = !rock && !earth && obs !== 'water' && getOre(game, x, y)
  const canGrow = game.world.level >= 0 && (!obs || (obs === 'earth' && workshop.follow))
  const kind = rock ? 'rock' : earth ? 'earth' : ore || (canGrow && rng() < 1 / 9 ? 'grass' : null)
  features[position] = kind ? { pos: position, x, y, kind, variant, ore: !!ore } : undefined
}
function invalidateFeatures(switched: boolean) {
  if (switched || ui.terrainCacheDirty) {
    seed = hashSeed(game.world.mapSeed)
    indexed.fill(0)
  } else for (const pos of ui.terrainCells) indexed[pos] = 0
}
function drawFeatures(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
  const t = ui.tileSize
  const biome = game.world.currentBiome
  x0 = Math.max(0, x0)
  x1 = Math.min(COLS - 1, x1)
  y0 = Math.max(0, y0)
  y1 = Math.min(ROWS - 1, y1)
  // A slice change only invalidates the decoration index. Populate
  // the visible blocks on demand, including the neighbours sampled by
  // the east/south seams and the four-tile junction at the far corner.
  const right = Math.min(COLS - 1, x1 + 1)
  const bottom = Math.min(ROWS - 1, y1 + 1)
  for (let y = y0; y <= bottom; y++)
    for (let i = y * COLS + x0; i <= y * COLS + right; i++) {
      if (indexed[i]) continue
      refreshCell(i)
      indexed[i] = 1
    }
  drawGround(ctx, seed, biome, game.world.level < 0, t, x0, y0, x1, y1)
  // Walk a block in stable row order, including one extra north/west
  // neighbour whose seam could reach over the block boundary.
  const visible: Feature[] = []
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const f = features[y * COLS + x]
      if (!f || (f.kind === 'grass' && detail.level === OVERVIEW)) continue
      visible.push(f)
      const { pos, kind } = f
      if (
        f.ore &&
        x + 1 < COLS &&
        features[pos + 1]?.kind === kind &&
        features[pos + COLS]?.kind === kind &&
        features[pos + COLS + 1]?.kind === kind
      )
        ctx.drawImage(junction(kind), (x + 0.5) * t, (y + 0.5) * t, t, t)
    }
  }
  // East and south only. Draw every seam behind both of its endpoints.
  for (const { pos, x, y, kind, variant, ore } of visible) {
    if (!ore) continue
    if (x + 1 < COLS && features[pos + 1]?.kind === kind)
      ctx.drawImage(oreSeam(kind, false, (variant >> 1) % 2), (x + 0.5) * t, y * t, t, t)
    if (features[pos + COLS]?.kind === kind)
      ctx.drawImage(oreSeam(kind, true, (variant >> 1) % 2), x * t, (y + 0.5) * t, t, t)
  }
  for (const { x, y, kind, variant } of visible) {
    const sprite =
      kind === 'grass' ? grass(variant) : kind === 'earth' ? cutEarth(variant) : outcrop(kind, variant, biome)
    ctx.drawImage(sprite, x * t, y * t, t, t)
  }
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
  // A level change only changes the view. Actual terrain edits invalidate
  // both views, including when they occurred on the floor we just left.
  // At Z0, following the surface changes the static artwork only where
  // terrain has been raised. Liquid, recesses and cover are drawn below.
  const { level } = game.world
  const raised = workshop.follow && (level !== 0 || terracesOf(game.world).tops.size > 0)
  const slice = 2 * level + Number(raised)
  const switched = lastSlice !== undefined && lastSlice !== slice
  lastSlice = slice
  const space = game.world.space
  if (terrain !== space) ui.terrainCacheDirty = true
  terrain = space
  invalidateFeatures(switched)
  backdrop(drawFeatures, switched, slice)
  ui.terrainCacheDirty = false
  ui.terrainCells.clear()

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
  if (
    hx > visX1 * ui.tileSize ||
    hy > visY1 * ui.tileSize ||
    hx + hs < visX0 * ui.tileSize ||
    hy + hs < visY0 * ui.tileSize
  )
    return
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
  ctx.save()
  ctx.translate(7, 9)
  casing(74, '#0913155e', '#09131520')
  ctx.restore()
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
