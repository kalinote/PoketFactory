import { dryCharge } from '@/data/bed'
import { createBuilding } from '@/buildings/factory'
import { isThermalChamber } from '@/buildings/kinds'
import type { GameState } from '@/core/types/game'
import { AREA, originalAtmosphere } from '@/data/atmosphere'
import { COLS } from '@/data/balance'
import { isBuildingId } from '@/data/buildings'
import { isFluidId } from '@/data/fluids'
import { isItemId } from '@/data/items'
import { isRecipeId } from '@/data/recipes'
import { resolveSubstanceId } from '@/data/substances'
import { lake as lakeBoundary } from '@/simulation/environment/boundaries'
import { getBuildingAt, getObstacle, isHub, setBuildingAt } from '@/world/grid'
import { siteOf, validCell } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'

// Work on a private parse of the save, before the usual strict schemas.
// Only well-formed, unregistered names qualify. Never turn malformed
// values, invalid coordinates or an unsupported format into usable data.
type Row = Record<string, unknown>
const row = (x: unknown): Row => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Row) : {})
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])
const identifier = (x: unknown): x is string =>
  typeof x === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x) && !Object.hasOwn(Object.prototype, x)
const known = (id: string) => isFluidId(id) || isItemId(id)
type Mark = (id: string) => void

function prune(raw: unknown, mark: Mark, valid: (key: string) => boolean = isFluidId) {
  const map = row(raw)
  let changed = false
  for (const [id, n] of Object.entries(map)) {
    if (!identifier(id) || valid(id)) continue
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw Error('物质数量无效')
    mark(id)
    delete map[id]
    changed = true
  }
  return changed
}

function cleanContents(b: Row, mark: Mark) {
  function absent(key: unknown, valid: (id: string) => boolean) {
    if (!identifier(key) || valid(key)) return false
    mark(key)
    return true
  }
  function filter(obj: Row, key: string, remove: (value: unknown) => boolean) {
    const items = obj[key]
    if (Array.isArray(items)) obj[key] = items.filter((v) => !remove(v))
  }
  // Old saves wrote the default filter mode as a material ID. Remove stale
  // reports before inspecting inventories, which can add genuine losses.
  if (typeof b.t === 'string' && (isThermalChamber(b.t) || b.t === 'chamber_ext')) {
    filter(b, 'missing', (id) => id === 'auto')
    if (Array.isArray(b.missing) && !b.missing.length) delete b.missing
  }
  function lostMaterial(raw: unknown, depth = 0): boolean {
    const mat = row(raw)
    if (depth === 0) filter(mat, 'items', (it) => lostItem(it, 1))
    // A solid with missing constituents must not turn into a pure, more
    // valuable one. Quarantine the whole piece, preserving its neighbours.
    const lost = prune(mat.comp, mark, (k) => resolveSubstanceId(k) !== null)
    const removed = prune(mat.fluids, mark)
    return lost || (removed && !Object.keys(row(mat.fluids)).length)
  }
  function lostItem(raw: unknown, depth = 0) {
    const it = row(raw)
    return (
      absent(typeof raw === 'string' ? raw : (it.t ?? it.type), isItemId) ||
      lostMaterial(it.mt ?? it.mat, depth)
    )
  }

  for (const [field, keys] of Object.entries({
    stage: ['f'],
    sm: ['lf', 'gIn', 'goB', 'loB'],
    fl: ['fm', 'fz', 'held'],
    cl: ['el', 'gi', 'go', 'lo'],
    ca: ['inf'],
    el: ['pending'],
    hx: ['fm'],
    bt: ['fm'],
    film: ['permeate', 'residue'],
    cell: ['splitGas'],
  }))
    for (const key of keys) prune(row(b[field])[key], mark)
  prune(b.fireAir, mark)
  const sm = row(b.sm),
    cl = row(b.cl),
    ca = row(b.ca),
    assembly = row(b.assembly)
  for (const [obj, key] of [
    [sm, 'ss'],
    [cl, 'wear'],
    [assembly, 'buffer'],
  ] as const)
    prune(obj[key], mark, isItemId)
  if (absent(sm.fuel, isItemId)) {
    delete sm.fuel
    delete sm.remaining
  }
  for (const [obj, key, valid] of [
    [row(b.fl), 'f', isFluidId],
    [row(b.gs), 'tg', isFluidId],
    [row(b.el), 'feed', isFluidId],
    [sm, 'sf', isItemId],
    [sm, 'gf', isFluidId],
    [row(b.ce), 'sf', isItemId],
    [row(b.ce), 'gf', isFluidId],
  ] as const) {
    if ((key === 'sf' || key === 'gf') && obj[key] === 'auto') delete obj[key]
    else if (absent(obj[key], valid)) delete obj[key]
  }
  for (const field of ['sm', 'ce', 'fl', 'te', 'st', 'gs']) {
    const filters = row(row(b[field]).pf)
    for (const face of Object.keys(filters)) filter(filters, face, (v) => absent(v, known))
  }
  if (lostItem(b.bi)) delete b.bi
  if (lostItem(ca.finished)) delete ca.finished
  if (lostMaterial(row(ca.casting).mat)) delete ca.casting
  for (const [obj, keys] of [
    [b, ['mi', 'mq']],
    [row(b.st), ['it']],
    [sm, ['sl', 'oQ', 'fb']],
    [row(b.fl), ['sl', 'oQ']],
    [cl, ['an', 'ca']],
    [row(b.pk), ['bf', 'oq']],
    [row(b.bt), ['oq']],
  ] as const) {
    for (const k of keys) filter(obj, k, (v) => lostItem(v))
  }
  for (const field of ['bufferTemps', 'bufferMats']) {
    const map = row(assembly[field])
    for (const id of Object.keys(map)) if (absent(id, isItemId)) delete map[id]
  }
  for (const [key, mats] of Object.entries(row(assembly.bufferMats))) {
    const lost = new Set<number>()
    list(mats).forEach((m, i) => {
      if (lostMaterial(m)) lost.add(i)
    })
    if (lost.size) {
      const buffer = row(assembly.buffer)
      buffer[key] = Math.max(0, Number(buffer[key]) - lost.size)
      for (const field of ['bufferTemps', 'bufferMats']) {
        const map = row(assembly[field])
        if (Array.isArray(map[key])) map[key] = map[key].filter((_, i) => !lost.has(i))
      }
    }
  }
  if (absent(assembly.outputItem, isItemId) || lostMaterial(assembly.outputMat)) {
    assembly.outputItem = null
    delete assembly.outputMat
  }
}

function plane(data: Row, air: Row) {
  const byPos = new Map<number, Row>()
  function mark(b: Row): Mark {
    return (id) => {
      const ids = (b.missing ??= [])
      if (Array.isArray(ids) && !ids.includes(id)) ids.push(id)
    }
  }
  for (const rec of list(data.buildings)) {
    const b = row(rec)
    const lostRecipe = b.t === 'assembler' && identifier(b.r) && !isRecipeId(b.r)
    if ((identifier(b.t) && !isBuildingId(b.t)) || lostRecipe) {
      const { x, y, t, d, r } = b
      for (const key of Object.keys(b)) delete b[key]
      Object.assign(b, { x, y, d, t: 'placeholder', missing: [lostRecipe ? r : t] })
    } else if (b.t !== 'placeholder') cleanContents(b, mark(b))
    if (typeof b.x === 'number' && typeof b.y === 'number') byPos.set(b.y * COLS + b.x, b)
  }
  for (const [owner, key] of [
    [data, 'modules'],
    [air, 'ports'],
  ] as const) {
    const entries = owner[key]
    if (!Array.isArray(entries)) continue
    owner[key] = entries.filter((raw) => {
      const config = row(raw),
        b = byPos.get(config.id as number)
      if (b?.t === 'placeholder') return false
      if (b) cleanContents(config, mark(b))
      return true
    })
  }
}

function fractionTotal(f: Row) {
  return Object.values(f).reduce<number>((sum, n) => {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw Error('环境组分无效')
    return sum + n
  }, 0)
}

// The ambient carrier is only used at zero pressure. Removing a gas
// scales the parcel down as well, so surviving gases do not multiply.
function atmosphere(raw: Row, mark: Mark, background = false, inherited?: unknown) {
  const f = row(raw.fractions)
  const previous = fractionTotal(f)
  if (!prune(f, mark)) return
  if (!Number.isFinite(previous) || Math.abs(previous - 1) > 0.00002) throw Error('环境组分比例无效')
  const rest = fractionTotal(f)
  if (rest > 0) for (const key of Object.keys(f)) f[key] = Number(f[key]) / rest
  else raw.fractions = background ? originalAtmosphere().base.fractions : {}
  const amount = raw.amountSL ?? inherited
  if (typeof amount === 'number') raw.amountSL = amount * rest
  else if (!rest) {
    raw.amountSL = 0
    raw.tempC ??= 25
    delete raw.excess
  }
}

export function migrateMissing(value: unknown) {
  const data = row(value),
    space = row(data.space),
    air = row(data.atmosphere)
  const markers = new Map<number, Set<string>>()
  const mark =
    (id: number): Mark =>
    (key) => {
      let missing = markers.get(id)
      if (!missing) markers.set(id, (missing = new Set()))
      missing.add(key)
    }
  plane(data, air)
  for (const level of list(space.levels)) plane(row(level), row(level))
  const history = new Set<string>()
  const remember = (id: string) => history.add(id)
  prune(data.deliveredCounts, remember, isItemId)
  for (const totals of [
    data.deliveredFluids,
    air.imported,
    air.exported,
    ...Object.values(row(space.materials)),
  ])
    prune(totals, remember)
  const h = row(space.hydrology)
  prune(h.initial, remember)
  for (const entry of list(h.boundaries)) {
    const b = row(entry)
    if (prune(b.stock, remember))
      b.total = Object.values(row(b.stock)).reduce<number>((s, n) => s + Number(n), 0)
    if (prune(b.fractions, mark(Number(b.xy)))) {
      const left = row(b.fractions)
      const sum = fractionTotal(left)
      if (!sum) {
        // Keep a disabled source at the original position. No replacement
        // material is manufactured after a source definition disappears.
        b.limit = 0
        b.fractions = { ...lakeBoundary.background.fractions }
      } else for (const key of Object.keys(left)) left[key] = Number(left[key]) / sum
    }
  }
  if (Array.isArray(space.grains))
    space.grains = space.grains.filter((cell) => {
      if (!Array.isArray(cell) || !Array.isArray(cell[1]) || !cell[1].length) return true
      const at = mark(cell[0])
      cell[1] = cell[1].filter((value: unknown) => {
        const grain = row(value)
        if (!identifier(grain.key) || isFluidId(grain.key)) return true
        if (typeof grain.amount !== 'number' || !(grain.amount > 0) || !Number.isFinite(grain.amount))
          throw Error('颗粒数量无效')
        at(grain.key)
        return false
      })
      return cell[1].length > 0
    })
  for (const key of ['liquids', 'deposits']) {
    const cells = space[key]
    if (!Array.isArray(cells)) continue
    space[key] = cells.filter((cell) => {
      if (!Array.isArray(cell)) return true
      const at = mark(cell[0])
      const keep = (stock: unknown) =>
        !prune(stock, at, key === 'deposits' ? (k) => isFluidId(k) || !!dryCharge(k) : isFluidId) ||
        Object.keys(row(stock)).length > 0
      if (key === 'deposits') return keep(cell[1])
      if (!Array.isArray(cell[1]) || !cell[1].length) return true
      cell[1] = cell[1].filter((l: unknown) => !Array.isArray(l) || keep(l[0]))
      return cell[1].length > 0
    })
  }
  const map = row(air.map),
    base = row(map.base)
  const amount = base.amountSL
  atmosphere(base, remember, true)
  for (const region of list(map.regions)) atmosphere(row(region), remember, true, amount)
  for (const parcel of list(data.media)) {
    const p = row(parcel),
      id = p.id as number
    const lake = id >= AREA && id < 2 * AREA
    if (lake) {
      const previous = fractionTotal(row(p.fractions))
      if (prune(p.fractions, mark(id - AREA))) {
        if (Math.abs(previous - 1) > 0.00002) throw Error('环境组分比例无效')
        const f = row(p.fractions)
        const total = fractionTotal(f)
        if (!total) {
          p.fractions = { ...lakeBoundary.background.fractions }
          continue
        }
        for (const key of Object.keys(f)) f[key] = Number(f[key]) / total
      }
    } else atmosphere(p, mark(!data.space ? id % AREA : id))
  }
  return { markers, history }
}

export function placeMissing(game: GameState, { markers, history }: ReturnType<typeof migrateMissing>) {
  if (!markers.size && !history.size) return
  const w = game.world
  const note = (ids: Set<string>, id: number) => {
    const { x, y, z } = siteOf(id)
    const local = atLevel(game, z)
    const b = getBuildingAt(local, x, y)
    const obstacle = getObstacle(local, x, y)
    if (!b && (isHub(local, x, y) || (obstacle && obstacle !== 'water'))) return false
    const target = b ?? createBuilding('placeholder', 0)
    target.missing = [...new Set([...(target.missing ?? []), ...ids])]
    if (!b) setBuildingAt(local, x, y, target)
    return true
  }
  const placed = new Set<string>()
  for (const [id, ids] of markers) {
    if (!validCell(w.space, id) || (!w.space.enabled && id >= AREA)) throw Error('占位坐标无效')
    if (note(ids, id)) for (const k of ids) placed.add(k)
    else for (const k of ids) history.add(k)
  }
  for (const k of placed) history.delete(k)
  if (history.size)
    for (const level of [w, ...w.space.levels.values()])
      for (const tiles of level.grid)
        for (const b of tiles) for (const k of b?.missing ?? []) history.delete(k)
  if (!history.size) return
  // Ledger-only references and blocked terrain have no free original tile.
  for (let i = 0; i < AREA; i++) {
    const id = (i + Math.floor(AREA / 2) + Math.floor(COLS / 2)) % AREA
    if (!w.grid[Math.floor(id / COLS)]?.[id % COLS] && note(history, id)) return
  }
  for (let i = 0; i < AREA; i++) if (note(history, i)) return
  throw Error('无可用占位位置')
}
