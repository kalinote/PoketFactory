import { validCell } from '@/world/space/geometry'
import * as v from 'valibot'
import type { GameState, WorldState } from '@/core/types/game'
import { AREA, UPPER_AIR, createAtmosphere, originalAtmosphere } from '@/data/atmosphere'
import { COLS, ROWS } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { isDirection } from '@/core/directions'
import { getBuildingAt } from '@/world/grid'

const finite = v.pipe(v.number(), v.finite())
const ratio = v.pipe(finite, v.minValue(0), v.maxValue(1))
const amount = v.pipe(finite, v.minValue(0), v.maxValue(1e12))
const id = v.pipe(finite, v.integer(), v.minValue(0), v.maxValue(AREA - 1))
const direction = v.picklist([0, 1, 2, 3])
const gasKey = v.pipe(
  v.string(),
  v.check(
    (k) => FLUIDS[k]?.kind === 'gas',
    (issue) => '存档含未注册物质或非气体 ' + String(issue.input),
  ),
)
const gases = v.record(gasKey, amount)
const totals = v.record(gasKey, v.pipe(finite, v.minValue(0)))
const temp = v.pipe(finite, v.minValue(-273), v.maxValue(4000))
const space = v.object({
  amountSL: v.pipe(amount, v.maxValue(1e8)),
  volumeL: v.pipe(finite, v.minValue(1), v.maxValue(1e8)),
  tempC: temp,
  room: v.pipe(finite, v.safeInteger(), v.minValue(0)),
  opening: ratio,
  permeability: ratio,
  fractions: v.pipe(
    gases,
    v.check((m) => Math.abs(Object.values(m).reduce((a, b) => a + b, 0) - 1) < 1e-9),
  ),
})
const region = v.pipe(
  v.object({
    ...v.partial(space).entries,
    x: id,
    y: id,
    width: v.pipe(id, v.minValue(1)),
    height: v.pipe(id, v.minValue(1)),
  }),
  v.check((r) => r.x + r.width <= COLS && r.y + r.height <= ROWS),
)
const wind = v.object({ dir: direction, speed: v.pipe(finite, v.minValue(0), v.maxValue(8)) })
const fields = v.object({
  map: v.object({
    version: v.picklist([1, 2]),
    layers: v.picklist([1, 2]),
    base: space,
    regions: v.pipe(
      v.array(region),
      v.maxLength(AREA),
      v.check((list) => list.reduce((n, r) => n + r.width * r.height, 0) <= 16 * AREA),
    ),
    wind: v.optional(wind),
  }),
  imported: v.optional(totals),
  exported: v.optional(totals),
  ports: v.optional(
    v.pipe(
      v.array(
        v.object({
          id,
          high: v.optional(v.boolean()),
          ducted: v.optional(v.boolean()),
          fireAir: v.optional(gases),
          fireTemp: v.optional(temp),
        }),
      ),
      v.maxLength(AREA),
    ),
  ),
  jets: v.optional(
    v.pipe(
      v.array(
        v.object({
          ...wind.entries,
          id: v.pipe(finite, v.integer(), v.minValue(0), v.maxValue(128 * AREA - 1)),
        }),
      ),
      v.maxLength(65 * AREA),
    ),
  ),
  breezes: v.optional(v.pipe(v.array(v.object({ ...wind.entries, id })), v.maxLength(AREA))),
})
type SavedAir = v.InferOutput<typeof fields>

export function saveAir(world: WorldState): SavedAir | undefined {
  const { map, jets, imported, exported } = world.atmosphere
  const ports: NonNullable<SavedAir['ports']> = []
  const breezes: NonNullable<SavedAir['breezes']> = []
  for (const [y, row] of world.grid.entries())
    for (const [x, b] of row.entries()) {
      const id = y * COLS + x
      if (b?.type === 'furnace' && (b.ducted || b.fireAir))
        ports.push({ id, ducted: b.ducted, fireAir: b.fireAir, fireTemp: b.fireTemp })
      if (b?.highPort && (b.type === 'intake' || b.type === 'vent')) ports.push({ id, high: true })
      const speed = world.envWindBoost[y]?.[x],
        dir = world.envWindDir[y]?.[x]
      if (speed && isDirection(dir)) breezes.push({ id, speed, dir })
    }
  // Empty historic maps can still round-trip to the original v1 body byte for byte.
  if (
    !ports.length &&
    !breezes.length &&
    !jets.size &&
    !world.media.size &&
    !Object.keys(imported).length &&
    !Object.keys(exported).length &&
    JSON.stringify(map) === JSON.stringify(originalAtmosphere())
  )
    return
  return { map, ports, breezes, jets: Array.from(jets, ([id, jet]) => ({ id, ...jet })), imported, exported }
}

// Both codecs validate into a detached candidate before replacing the live map.
export function restoreAir(game: GameState, raw: unknown) {
  const data = v.parse(fields, raw, { abortEarly: true })
  const world = game.world
  const a = createAtmosphere(data.map)
  a.imported = data.imported ?? {}
  a.exported = data.exported ?? {}
  const used = new Set<number>()
  for (const p of data.ports ?? []) {
    if (used.has(p.id)) throw new Error('环境接口重复')
    used.add(p.id)
    const b = getBuildingAt(game, p.id % COLS, Math.floor(p.id / COLS))
    if (b?.type === 'placeholder') continue
    if (p.high && a.map.layers === 2 && (b?.type === 'vent' || b?.type === 'intake')) b.highPort = true
    else if (b?.type === 'furnace' && !p.high) {
      b.ducted = p.ducted
      b.fireAir = p.fireAir
      b.fireTemp = p.fireTemp
    } else throw new Error('空气接口无效')
  }
  for (const { id, dir, speed } of data.jets ?? []) {
    if (
      (world.space.enabled
        ? !validCell(world.space, id)
        : id >= AREA && (id < UPPER_AIR || a.map.layers !== 2)) ||
      a.jets.has(id)
    )
      throw new Error('风场坐标无效')
    a.jets.set(id, { dir, speed })
  }
  for (const { id, dir, speed } of data.breezes ?? []) {
    const x = id % COLS,
      y = Math.floor(id / COLS)
    const boost = world.envWindBoost[y],
      angle = world.envWindDir[y]
    if (!boost || !angle || boost[x]) throw new Error('风场记录无效')
    boost[x] = speed
    angle[x] = dir
  }
  world.atmosphere = a
}
