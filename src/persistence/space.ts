import * as v from 'valibot'
import type { Building } from '@/core/types/building'
import type { GameState, RuntimeState, WorldState } from '@/core/types/game'
import { AREA } from '@/data/atmosphere'
import { COLS } from '@/data/balance'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { atLevel } from '@/world/space/levels'
import { panelPrice } from '@/data/structure'
import { unsupported } from '@/world/space/support'
import {
  adjacent,
  gasVolume,
  siteOf,
  terrain,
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
import { building, type SavedBuilding } from './json/schema'
import { restoreBuilding } from './json/building'
import { restoreModules, saveModules } from './modules'

const finite = v.pipe(v.number(), v.finite())
const count = v.pipe(finite, v.safeInteger(), v.minValue(0))
const coord = v.pipe(finite, v.safeInteger(), v.minValue(-MAX_HEIGHT), v.maxValue(MAX_HEIGHT))
const positive = v.pipe(finite, v.minValue(0))
const ratio = v.pipe(positive, v.maxValue(1))
const temp = v.pipe(finite, v.minValue(-273), v.maxValue(10000))
const cells = AREA * (2 * MAX_HEIGHT + 1)
const format = v.object({
  version: v.literal(1),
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
    latent: finite,
    excavated: count,
    filled: count,
  }),
  changed: v.pipe(v.array(count), v.maxLength(cells)),
  water: v.pipe(v.array(v.tuple([count, v.pipe(finite, v.gtValue(0)), temp])), v.maxLength(cells)),
  panels: v.pipe(
    v.array(
      v.object({
        cell: count,
        dir: v.picklist([0, 1, 2, 3, 4, 5]),
        material: v.picklist(['iron', 'copper', 'insulated']),
        fitting: v.picklist(['wall', 'valve', 'inlet', 'outlet', 'pipe', 'heat']),
        height: ratio,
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
    ({ cell, dir, material, fitting, opening, height, temp, thickness, paid }) => ({
      cell,
      dir,
      material,
      fitting,
      opening,
      height,
      temp,
      thickness,
      paid,
    }),
  )
  return {
    version: 1,
    minZ: s.minZ,
    maxZ: s.maxZ,
    liters: s.liters,
    elapsed: s.elapsed,
    ledger: s.ledger,
    changed: [...s.changed],
    water: Array.from(s.water, ([id, w]) => [id, w.liters, w.temp]),
    panels,
    levels,
    placeDir: runtime.placeDir,
    speed: runtime.speedMult,
  }
}
export function parseSpace(game: GameState, raw: unknown) {
  const data = v.parse(format, raw, { abortEarly: true })
  const w = game.world,
    s = w.space
  if (data.minZ > 0 || data.maxZ < 0) throw Error('缺少地表')
  Object.assign(s, {
    enabled: true,
    minZ: data.minZ,
    maxZ: data.maxZ,
    liters: data.liters,
    elapsed: data.elapsed,
    ledger: data.ledger,
  })
  game.runtime.placeDir = data.placeDir
  game.runtime.speedMult = data.speed
  for (const id of data.changed) {
    if (!validCell(s, id) || s.changed.has(id) || lakeCell(w, id)) throw Error('地形记录无效')
    const { x, y, z } = siteOf(id)
    if ((z === 0 || z === -1) && (getOre(game, x, y) || isHub(game, x, y) || terrain(w, id) === 'water'))
      throw Error('受保护的地形')
    s.changed.add(id)
  }
  for (const p of data.panels) {
    const key = faceKey(s, p.cell, p.dir)
    if (!validCell(s, p.cell) || s.panels.has(key)) throw Error('板面无效或重复')
    if (p.paid > panelPrice(p.material, p.fitting, p.thickness)) throw Error('板材成本无效')
    const other = adjacent(s, p.cell, p.dir)
    if (
      p.fitting !== 'wall' &&
      (solid(w, p.cell) || (solid(w, other) && !(p.fitting === 'valve' && lakeCell(w, other))))
    )
      throw Error('接口与地形冲突')
    s.panels.set(key, p)
  }
  return data
}
export function restoreLevels(game: GameState, data: Snapshot) {
  const w = game.world,
    s = w.space
  for (const [id, liters, temp] of data.water) {
    if (!validCell(s, id) || solid(w, id) || liters > cellVolume(w, id) + 1e-7 || s.water.has(id))
      throw Error('水体无效或重复')
    s.water.set(id, { liters, temp })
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
    const originalRock = heightOf(id) === 0 && !s.changed.has(id) && terrain(w, id) === 'rock'
    if (parcel.amountSL && !originalRock && gasVolume(w, id) === 0) throw Error('没有可用气相容积')
  }
  if (unsupported(w) !== null) throw Error('存在未支撑的构件或设备')
}
