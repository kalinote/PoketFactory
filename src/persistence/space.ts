import { previousChemistry } from './reactionUpgrade'
import { dryCharge } from '@/data/bed'
import { screenLoad } from '@/world/space/links'
import { inserts, validInsert } from '@/data/interfaces'
import { salts } from '@/simulation/fluid/solids'
import { METRIC } from '@/data/scale'
import { join, postPrice } from '@/world/space/lines'
import { applyChannel, watershedProfile } from '@/world/watershed'
import { hydraulic } from '@/simulation/fluid/liquids'
import { isFluidId, FLUIDS } from '@/data/fluids'
import { layer } from '@/simulation/fluid/liquids'
import { setLayers } from '@/simulation/space/matter'
import { solidStock } from '@/simulation/fluid/solids'
import * as v from 'valibot'
import { validControl } from '@/simulation/fluid/control'
import type { Building, SignalControl } from '@/core/types/building'
import type { GameState, RuntimeState, WorldState } from '@/core/types/game'
import { AREA } from '@/data/atmosphere'
import { COLS, PUMP_RATE_LS } from '@/data/balance'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { atLevel } from '@/world/space/levels'
import { panelPrice } from '@/data/structure'
import { unsupported } from '@/world/space/support'
import {
  adjacent,
  naturalRock,
  gasVolume,
  siteOf,
  terrain,
  UP,
  MAX_HEIGHT,
  cellId,
  cellVolume,
  faceKey,
  solid,
  validCell,
  lakeCell,
  heightOf,
} from '@/world/space/geometry'
import { getBuildingAt, setBuildingAt, getOre, isHub } from '@/world/grid'
import { restoreAir, saveAir } from './air'
import { building, sensorTag, signalControl, type SavedBuilding } from './json/schema'
import { restoreBuilding } from './json/building'
import { restoreModules, saveModules } from './modules'

const finite = v.pipe(v.number(), v.finite())
const count = v.pipe(finite, v.safeInteger(), v.minValue(0))
const coord = v.pipe(finite, v.safeInteger(), v.minValue(-MAX_HEIGHT), v.maxValue(MAX_HEIGHT))
const positive = v.pipe(finite, v.minValue(0))
const ratio = v.pipe(positive, v.maxValue(1))
const temp = v.pipe(finite, v.minValue(-273), v.maxValue(10000))
const cells = AREA * (2 * MAX_HEIGHT + 1)
// Measured in standard litres, only for old, completely filled liquid cells.
const LEGACY_TRAPPED_GAS_SL = 1e-7
const stock = v.record(
  v.pipe(
    v.string(),
    v.guard(isFluidId, (issue) => '存档含未注册物质 ' + String(issue.input)),
  ),
  positive,
)
const xy = v.pipe(count, v.maxValue(AREA - 1))
const waterStock = v.pipe(
  stock,
  v.check((m) => Object.keys(m).every((k) => FLUIDS[k]?.kind === 'liquid'), '水域记录中混入了非液态物质'),
)
const waterMap = v.object({
  version: v.literal(1),
  origin: v.picklist(['new', 'legacy']),
  beds: v.pipe(v.array(v.tuple([xy, v.pipe(count, v.maxValue(MAX_HEIGHT))])), v.maxLength(AREA)),
  channel: v.pipe(v.array(xy), v.maxLength(AREA)),
  initial: waterStock,
  initialHeat: finite,
  boundaries: v.pipe(
    v.array(
      v.object({
        kind: v.picklist(['headwater', 'outflow', 'spring', 'legacy']),
        xy,
        level: finite,
        limit: v.pipe(positive, v.maxValue(1e8)),
        fractions: waterStock,
        temp,
        total: positive,
        heat: finite,
        stock: waterStock,
      }),
    ),
    v.maxLength(AREA),
  ),
})
const totals = v.record(v.pipe(v.string(), v.maxLength(100)), finite)
const format = v.object({
  chemistryModel: v.optional(v.literal(1)),
  chemistry: v.optional(
    v.object({
      cell: count,
      started: positive,
      reference: totals,
      stock: totals,
      initial: totals,
      feed: totals,
      lost: totals,
      net: totals,
      heat: totals,
    }),
  ),
  process: v.optional(
    v.object({
      cells: v.pipe(v.array(count), v.minLength(1), v.maxLength(128)),
      splitter: count,
      product: count,
      reflux: v.optional(count),
      returnInlet: v.optional(count),
      inTransit: v.optional(totals),
      started: positive,
      goal: v.optional(v.pipe(positive, v.gtValue(0))),
      reached: v.optional(positive),
      first: v.optional(positive),
      initial: totals,
      initialL: positive,
      feed: totals,
      collected: totals,
      returned: totals,
      bottoms: totals,
      exhaust: totals,
      heating: positive,
      cooling: positive,
    }),
  ),
  version: v.picklist([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
  replacedRocks: v.optional(v.pipe(v.array(count), v.maxLength(AREA))),
  scale: v.optional(v.picklist(['legacy', METRIC])),
  transfer: v.optional(
    v.object({
      elapsed: positive,
      liquidL: positive,
      solidL: positive,
      gasSL: positive,
      backgroundSL: v.record(v.string(), finite),
      backgroundHeat: finite,
      plateHeat: finite,
    }),
  ),
  hydrology: v.optional(waterMap),
  momentum: v.optional(
    v.pipe(
      v.array(
        v.tuple([
          v.pipe(finite, v.safeInteger(), v.minValue(-2 * AREA), v.maxValue(128 * AREA * 6 - 1)),
          finite,
        ]),
      ),
      v.maxLength(cells * 3 + 2 * AREA),
    ),
  ),
  posts: v.optional(v.pipe(v.array(v.tuple([count, coord, count, v.boolean()])), v.maxLength(cells))),
  joints: v.optional(v.pipe(v.array(v.tuple([count, count])), v.maxLength(cells * 3))),
  minZ: coord,
  maxZ: coord,
  liters: v.optional(v.pipe(finite, v.minValue(1), v.maxValue(1e6))),
  elapsed: positive,
  ledger: v.object({
    lakeIn: positive,
    lakeOut: positive,
    pipeIn: positive,
    pipeOut: positive,
    gasIn: positive,
    gasOut: positive,
    steamIn: positive,
    steamOut: positive,
    vaporized: positive,
    condensed: positive,
    heatIn: positive,
    heatOut: positive,
    carriedIn: v.optional(finite, 0),
    carriedOut: v.optional(finite, 0),
    pumpHeat: v.optional(finite, 0),
    atmosphericHeat: v.optional(finite, 0),
    groundHeat: v.optional(finite, 0),
    latent: finite,
    excavated: count,
    filled: count,
  }),
  changed: v.pipe(v.array(count), v.maxLength(cells)),
  water: v.optional(
    v.pipe(v.array(v.tuple([count, v.pipe(finite, v.gtValue(0)), temp])), v.maxLength(cells)),
  ),
  liquids: v.optional(
    v.pipe(
      v.array(v.tuple([count, v.pipe(v.array(v.tuple([stock, temp])), v.minLength(1))])),
      v.maxLength(cells),
    ),
  ),
  grains: v.optional(
    v.pipe(
      v.array(
        v.tuple([
          count,
          v.pipe(
            v.array(
              v.object({
                key: v.string(),
                group: v.pipe(v.string(), v.maxLength(150)),
                um: finite,
                amount: positive,
                temp,
                face: v.optional(count),
                settled: v.optional(v.literal(true)),
                line: v.optional(v.literal(true)),
              }),
            ),
            v.minLength(1),
            v.maxLength(4096),
          ),
        ]),
      ),
      v.maxLength(cells),
    ),
  ),
  deposits: v.optional(
    v.pipe(
      v.array(
        v.tuple([
          count,
          v.record(
            v.pipe(
              v.string(),
              v.guard((k): k is string => isFluidId(k) || !!dryCharge(k)),
            ),
            positive,
          ),
          temp,
        ]),
      ),
      v.maxLength(cells),
    ),
  ),
  materials: v.optional(
    v.object({
      in: stock,
      solidIn: stock,
      absorbed: stock,
      released: stock,
      out: stock,
      vaporized: stock,
      condensed: stock,
      frozen: stock,
      melted: stock,
      precipitated: stock,
      dissolved: stock,
    }),
  ),
  panels: v.pipe(
    v.array(
      v.object({
        cell: count,
        dir: v.picklist([0, 1, 2, 3, 4, 5]),
        material: v.picklist(['iron', 'copper', 'insulated']),
        fitting: v.picklist([
          'wall',
          'valve',
          'inlet',
          'outlet',
          'tap',
          'pipe',
          'heat',
          'diffuser',
          'spill',
          'charge',
          'riser',
          'sieve',
          'baffle',
        ]),
        sensorTag,
        control: signalControl,
        height: ratio,
        span: v.optional(ratio),
        porosity: v.optional(ratio),
        pore: v.optional(finite),
        opening: ratio,
        temp,
        thickness: v.pipe(finite, v.minValue(0.25), v.maxValue(4)),
        paid: v.pipe(count, v.maxValue(1000)),
      }),
    ),
    v.maxLength(cells * 6),
  ),
  placeDir: v.picklist([0, 1, 2, 3]),
  speed: v.picklist([1, 2]),
  levels: v.pipe(
    v.array(
      v.object({
        z: coord,
        buildings: v.pipe(v.array(building), v.minLength(1), v.maxLength(AREA)),
        modules: v.optional(v.unknown()),
        ports: v.optional(v.unknown()),
        breezes: v.optional(v.unknown()),
        temp: v.pipe(v.array(v.tuple([v.pipe(count, v.maxValue(AREA - 1)), temp])), v.maxLength(AREA)),
      }),
    ),
    v.maxLength(MAX_HEIGHT * 2),
  ),
})
type Snapshot = v.InferOutput<typeof format>
export function saveSpace(
  w: WorldState,
  runtime: RuntimeState,
  save: (b: Building, x: number, y: number) => SavedBuilding,
  signal: (c: SignalControl) => SignalControl,
) {
  const s = w.space
  if (!s.enabled) return
  const levels = []
  for (const world of s.levels.values()) {
    const buildings: SavedBuilding[] = []
    const temp: [number, number][] = []
    for (const [y, row] of world.grid.entries())
      for (const [x, b] of row.entries()) {
        if (b) buildings.push(save(b, x, y))
        const t = world.envTempGrid[y]?.[x]
        if (t !== undefined && t !== 25) temp.push([y * COLS + x, t])
      }
    const air = saveAir(world)
    if (buildings.length)
      levels.push({
        z: world.level,
        buildings,
        temp,
        modules: saveModules(world),
        ports: air?.ports,
        breezes: air?.breezes,
      })
  }
  const panels = Array.from(
    s.panels.values(),
    ({
      cell,
      dir,
      material,
      fitting,
      opening,
      height,
      span,
      pore,
      porosity,
      temp,
      thickness,
      paid,
      sensorTag,
      control,
    }) => ({
      cell,
      sensorTag,
      control: control && signal(control),
      dir,
      material,
      fitting,
      opening,
      height,
      span,
      pore,
      porosity,
      temp,
      thickness,
      paid,
    }),
  )
  return {
    grains: s.grains.size ? [...s.grains] : undefined,
    chemistryModel: 1 as const,
    chemistry: s.chemistry,
    process: s.process,
    version:
      s.nodes?.length || s.projects?.length || panels.some((p) => p.control && p.fitting === 'heat')
        ? 10
        : s.chemistry ||
            panels.some((p) => p.fitting === 'charge') ||
            [...s.deposits.values()].some((d) => Object.keys(d.amounts).some(dryCharge))
          ? 9
          : s.process || panels.some((p) => p.fitting === 'spill' || p.fitting === 'riser')
            ? 8
            : s.grains.size || panels.some((p) => inserts[p.fitting])
              ? 7
              : panels.some((p) => p.fitting === 'tap' || p.sensorTag || p.control)
                ? 6
                : s.replacedRocks?.size
                  ? 5
                  : s.scale === METRIC
                    ? 4
                    : s.hydrology
                      ? 3
                      : 2,
    replacedRocks: s.replacedRocks?.size ? [...s.replacedRocks] : undefined,
    scale: s.scale,
    transfer: s.transfer,
    momentum: s.momentum?.size ? [...s.momentum] : undefined,
    hydrology: s.hydrology
      ? { ...s.hydrology, beds: [...s.hydrology.beds], channel: [...s.hydrology.channel] }
      : undefined,
    minZ: s.minZ,
    maxZ: s.maxZ,
    liters: s.liters,
    elapsed: s.elapsed,
    ledger: s.ledger,
    changed: [...s.changed],
    posts: s.posts.size ? Array.from(s.posts, ([head, p]) => [head, p.foot, p.paid, p.auto]) : undefined,
    joints: s.joints.size
      ? [...s.joints].flatMap(([key, to]) => (Math.floor(key / 6) < to ? [[Math.floor(key / 6), to]] : []))
      : undefined,
    liquids: Array.from(s.liquids, ([id, c]) => [id, c.layers.map((l) => [l.fluids, l.temp])]),
    deposits: Array.from(s.deposits, ([id, d]) => [id, d.amounts, d.temp]),
    materials: s.materials,
    panels,
    levels,
    placeDir: runtime.placeDir,
    speed: runtime.speedMult,
  }
}
export function parseSpace(game: GameState, raw: unknown) {
  if (
    raw &&
    typeof raw === 'object' &&
    'version' in raw &&
    typeof raw.version === 'number' &&
    raw.version > 10
  )
    throw Error('此空间存档需要更新的游戏版本')
  const data = v.parse(format, raw, { abortEarly: true })
  const w = game.world,
    s = w.space
  if (!data.chemistryModel && data.version < 9) previousChemistry.add(s)
  const extended = data.version >= 5
  const hasHydraulicPanel = data.panels.some((p) => p.fitting === 'tap' || p.control || p.sensorTag)
  if (data.version < 7 && (data.grains || data.panels.some((p) => inserts[p.fitting])))
    throw Error('工艺构件与版本不符')
  if (data.version < 7 && (data.version === 6) !== hasHydraulicPanel) throw Error('水利接口与存档版本不符')
  if (
    extended
      ? !data.scale || (data.version === 5 && !data.replacedRocks) || data.replacedRocks?.length === 0
      : data.replacedRocks !== undefined
  )
    throw Error('地表材质与存档版本不符')
  if (
    data.version === 4 || (extended && data.scale === METRIC)
      ? data.scale !== METRIC || data.liters !== undefined
      : data.scale === METRIC || data.transfer !== undefined
  )
    throw Error('空间尺度与存档版本不符')
  if (data.minZ > 0 || data.maxZ < 0) throw Error('缺少地表')
  Object.assign(s, {
    enabled: true,
    scale: data.scale ?? 'legacy',
    transfer: data.transfer,
    minZ: data.minZ,
    maxZ: data.maxZ,
    liters: data.liters,
    elapsed: data.elapsed,
    momentum: new Map(data.momentum),
    ledger: data.ledger,
  })
  // Underground cell IDs use the high bands of the spatial address.
  for (const [key] of data.momentum ?? []) {
    const id = key < 0 ? Math.floor((-key - 1) / 2) : Math.floor(key / 6)
    const dir = key < 0 ? ((-key - 1) % 2) + 1 : key % 6
    if (!validCell(s, id) || (dir !== 1 && dir !== 2 && dir !== UP) || adjacent(s, id, dir) < 0)
      throw Error('无效的液体流动方向')
  }
  if ((!extended && data.version >= 3 !== !!data.hydrology) || (data.scale === METRIC && !data.hydrology))
    throw Error('水域版本与数据不符')
  if (data.hydrology) {
    const h = data.hydrology
    const beds = new Map(h.beds),
      channel = new Set(h.channel)
    if (
      beds.size !== h.beds.length ||
      channel.size !== h.channel.length ||
      (h.origin === 'legacy' && channel.size)
    )
      throw Error('水域地形无效')
    for (const id of channel) if (!beds.has(id)) throw Error('缺少河床')
    applyChannel(w, channel)
    for (let id = 0; id < AREA; id++) {
      const depth = beds.get(id) ?? 0
      if (
        (terrain(w, id) === 'water') !== beds.has(id) ||
        depth > -s.minZ ||
        (h.origin === 'new' && beds.has(id) && depth === 0)
      )
        throw Error('岸线与河床不符')
    }
    const outlets = new Set<number>()
    for (const b of h.boundaries) {
      if (
        !beds.has(b.xy) ||
        outlets.has(b.xy) ||
        b.level < s.minZ ||
        b.level > s.maxZ + 1 ||
        (beds.get(b.xy) === 0 && b.kind !== 'legacy') ||
        (b.kind === 'legacy' && h.origin !== 'legacy') ||
        Math.abs(hydraulic(b.fractions).liters - 1) > 1e-8 ||
        Math.abs(hydraulic(b.stock).liters - b.total) > 1e-6 * Math.max(1, b.total)
      )
        throw Error('水域边界无效')
      // Migrated surface pumps used a synthetic source capped at the old
      // pump rating. Preserve disabled and custom source limits.
      if (data.version < 4 && b.kind === 'legacy' && b.limit === 40) b.limit = PUMP_RATE_LS
      outlets.add(b.xy)
    }
    s.hydrology = { ...h, beds, channel }
  }
  game.runtime.placeDir = data.placeDir
  game.runtime.speedMult = data.speed
  for (const id of data.changed) {
    if (!validCell(s, id) || s.changed.has(id) || lakeCell(w, id)) throw Error('地形记录无效')
    const { x, y, z } = siteOf(id)
    if (
      (z === 0 || z === -1) &&
      (getOre(game, x, y) || isHub(game, x, y) || (!s.hydrology && terrain(w, id) === 'water'))
    )
      throw Error('受保护的地形')
    s.changed.add(id)
  }
  if (data.replacedRocks) {
    const replaced = new Set<number>()
    for (const id of data.replacedRocks) {
      if (
        !validCell(s, id) ||
        id >= AREA ||
        s.changed.has(id) ||
        terrain(w, id) !== 'rock' ||
        replaced.has(id)
      )
        throw Error('无效的地表材质覆盖')
      replaced.add(id)
    }
    s.replacedRocks = replaced
  }
  for (const [id, foot, paid, auto] of data.posts ?? []) {
    if (
      !validCell(s, id) ||
      s.posts.has(id) ||
      foot < s.minZ ||
      foot >= heightOf(id) ||
      paid > postPrice(heightOf(id) - foot)
    )
      throw Error('支架记录无效')
    s.posts.set(id, { foot, paid, auto })
  }
  for (const [a, b] of data.joints ?? []) {
    const n = s.joints.size
    if (a >= b || !join(s, a, b) || s.joints.size !== n + 2) throw Error('跨层连接冲突')
  }
  for (const p of data.panels) {
    const key = faceKey(s, p.cell, p.dir)
    if (!validCell(s, p.cell) || s.panels.has(key)) throw Error('板面无效或重复')
    if (!validInsert(p)) throw Error('无效的开孔率或孔径')
    if (p.fitting === 'charge' && (data.version < 9 || p.dir >= 4)) throw Error('穿板料口参数无效')
    if (p.fitting === 'riser' && (data.version < 8 || p.dir < UP)) throw Error('升气孔板参数无效')
    if (p.fitting === 'spill' && (data.version < 8 || p.dir === UP || p.span)) throw Error('降液口参数无效')
    if (p.paid > panelPrice(p.material, p.fitting, p.thickness)) throw Error('板材成本无效')
    const other = adjacent(s, p.cell, p.dir)
    if (
      p.fitting !== 'wall' &&
      (solid(w, p.cell) || (solid(w, other) && !(p.fitting === 'valve' && lakeCell(w, other))))
    )
      throw Error('接口与地形冲突')
    if (
      p.control &&
      ((p.fitting !== 'valve' && p.fitting !== 'heat') || !p.control.probe || !validControl(p.control))
    )
      throw Error('闸门控制参数无效')
    s.panels.set(key, p)
  }
  if (data.chemistry) {
    if (
      data.version < 9 ||
      !validCell(s, data.chemistry.cell) ||
      solid(w, data.chemistry.cell) ||
      data.chemistry.started > s.elapsed + 1e-6
    )
      throw Error('反应计量位置或时间无效')
    s.chemistry = data.chemistry
  }
  const m = data.process
  if (m) {
    if (
      data.version < 8 ||
      m.started > s.elapsed ||
      (m.reached !== undefined &&
        (!m.goal ||
          m.first === undefined ||
          m.reached < m.first ||
          m.reached > s.elapsed - m.started + 1e-6)) ||
      (m.first ?? 0) > s.elapsed - m.started + 1e-6 ||
      !m.cells.includes(m.splitter) ||
      new Set(m.cells).size !== m.cells.length ||
      m.cells.some((id) => !validCell(s, id)) ||
      m.product === m.reflux ||
      (m.returnInlet !== undefined) !== !!m.inTransit ||
      (m.returnInlet !== undefined &&
        (!m.cells.includes(s.panels.get(m.returnInlet)?.cell ?? -1) ||
          m.returnInlet === m.product ||
          m.returnInlet === m.reflux ||
          !['tap', 'inlet'].includes(s.panels.get(m.returnInlet)?.fitting ?? ''))) ||
      ![m.product, m.reflux].every((k) => {
        if (k === undefined) return true
        const p = s.panels.get(k)
        return (
          p && (p.cell === m.splitter || (p.fitting === 'valve' && adjacent(s, p.cell, p.dir) === m.splitter))
        )
      })
    )
      throw Error('工艺测点无效')
    s.process = m
  }
  return data
}
export function restoreLevels(game: GameState, data: Snapshot) {
  const w = game.world,
    s = w.space
  // The first parsing pass only knows the default atmosphere. The old
  // headwater signature depends on the actual local volume and layer count.
  if (data.version < 4 && s.hydrology) {
    for (const b of s.hydrology.boundaries) {
      const cap = cellVolume(w, b.xy)
      if (b.kind === 'headwater' && Math.abs(b.limit - cap * 0.014) < 1e-7)
        b.limit = cap * watershedProfile.inflow
    }
  }
  if (data.version === 1 && (!data.water || data.liquids || data.deposits || data.materials))
    throw Error('旧版空间库存格式无效')
  if (data.version >= 2 && data.water) throw Error('新版空间不能混入旧水格')
  if (data.version >= 2 && (!data.liquids || !data.deposits || !data.materials))
    throw Error('空间物质库存缺失')
  if (data.materials) s.materials = data.materials
  else {
    // In v1, the only free liquid was water. Earlier sensors recorded
    // total gas and one vapour counter, not the remaining gas identities.
    const l = s.ledger,
      m = s.materials
    if (l.pipeIn + l.lakeIn) m.in.water = l.pipeIn + l.lakeIn
    if (l.pipeOut + l.lakeOut) m.out.water = l.pipeOut + l.lakeOut
    if (l.steamIn) m.in.steam = l.steamIn
    if (l.steamOut) m.out.steam = l.steamOut
    if (l.vaporized) m.vaporized.water = l.vaporized
    if (l.condensed) m.condensed.water = l.condensed
  }
  for (const [id, liters, temp] of data.water ?? []) {
    if (!validCell(s, id) || solid(w, id) || liters > cellVolume(w, id) + 1e-7 || s.liquids.has(id))
      throw Error('水体无效或重复')
    setLayers(s, id, [layer({ water: liters }, temp)])
  }
  for (const [id, amounts, temp] of data.deposits ?? []) {
    if (data.version < 9 && Object.keys(amounts).some(dryCharge)) throw Error('料床版本不符')
    const d = solidStock(amounts, temp)
    if (!validCell(s, id) || solid(w, id) || s.deposits.has(id) || d.liters > cellVolume(w, id) + 1e-7)
      throw Error('沉积物超容或重复')
    s.deposits.set(id, d)
  }
  for (const [id, list] of data.grains ?? []) {
    if (!validCell(s, id) || solid(w, id) || s.grains.has(id)) throw Error('颗粒位置无效')
    let liters = 0
    for (const a of list) {
      if (!salts.get(a.key)?.particles || !(a.um >= 1 && a.um <= 10000 && a.amount > 0))
        throw Error('无效的悬浮颗粒')
      if (a.settled && (a.face !== undefined || a.line)) throw Error('重复的颗粒状态')
      if (a.face !== undefined) {
        const p = s.panels.get(a.face)
        if (
          a.line ||
          !p ||
          !inserts[p.fitting]?.screen ||
          (id !== p.cell && adjacent(s, p.cell, p.dir) !== id)
        )
          throw Error('滤饼位置无效')
      }
      liters += a.amount
    }
    if (liters > gasVolume(w, id) + 1e-7) throw Error('颗粒超容')
    s.grains.set(id, list)
  }
  for (const p of s.panels.values()) if (inserts[p.fitting]?.screen) screenLoad(s, p)
  for (const [id, parts] of data.liquids ?? []) {
    if (!validCell(s, id) || solid(w, id) || s.liquids.has(id)) throw Error('液体位置无效或重复')
    const layers = parts.map(([map, t]) => layer(map, t))
    if (
      new Set(layers.map((l) => l.group)).size !== layers.length ||
      layers.reduce((n, l) => n + l.liters, 0) > gasVolume(w, id) + 1e-7
    )
      throw Error('液层超容或重复')
    setLayers(s, id, layers)
  }
  for (const plane of data.levels) {
    if (!plane.z || s.levels.has(plane.z)) throw Error('重复的高度层')
    const level = atLevel(game, plane.z)
    for (const b of plane.buildings) {
      if (solid(w, cellId(b.x, b.y, plane.z)) || getBuildingAt(level, b.x, b.y))
        throw Error('跨层设备坐标冲突')
      setBuildingAt(level, b.x, b.y, restoreBuilding(b))
    }
    if (plane.modules) restoreModules(level, plane.modules)
    if (plane.ports || plane.breezes) {
      restoreAir(level, { map: w.atmosphere.map, ports: plane.ports, breezes: plane.breezes })
      level.world.atmosphere = w.atmosphere
    }
    recomputePowerGrid(level)
    const temperatures = new Set<number>()
    for (const [id, t] of plane.temp) {
      if (temperatures.has(id)) throw Error('温度记录重复')
      temperatures.add(id)
      const row = level.world.envTempGrid[Math.floor(id / COLS)]
      if (row) row[id % COLS] = t
    }
  }
  for (const [id, parcel] of w.media) {
    // Old surface rocks can carry original, pre-excavation air records.
    const originalRock = naturalRock(w, id)
    if (parcel.amountSL && !originalRock && gasVolume(w, id) === 0) {
      // Older equal-volume swaps and returned flow fractions could trap
      // sub-resolution air on a closed face. Never touch a real gas pocket,
      // a dry solid or a measurable inventory in a completely full cell.
      if (!s.liquids.has(id) || parcel.amountSL > LEGACY_TRAPPED_GAS_SL) throw Error('没有可用气相容积')
      w.media.delete(id)
    }
  }
  if (unsupported(w) !== null) throw Error('存在未支撑的构件或设备')
}
