import * as v from 'valibot'
import { versionedDevices } from '@/buildings/factory'
import type { Building } from '@/core/types/building'
import type { Material } from '@/core/types/material'
import type { GameState, WorldState } from '@/core/types/game'
import { isBuildable } from '@/data/buildings'
import { COLS, ROWS } from '@/data/balance'
import { isItemId } from '@/data/items'
import { FLUIDS, isFluidId } from '@/data/fluids'
import { films, moduleLimits } from '@/data/membranes'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { innerMaterial } from './json/schema'

const num = v.pipe(v.number(), v.finite())
const bar = v.optional(v.pipe(num, v.minValue(0), v.maxValue(500)))
const temperature = v.pipe(num, v.minValue(-273.15), v.maxValue(10000))
const gas = v.record(
  v.pipe(
    v.string(),
    v.guard(isFluidId),
    v.check((k) => FLUIDS[k].kind === 'gas'),
  ),
  v.pipe(num, v.minValue(0), v.maxValue(1e6)),
)
const pool = v.pipe(
  gas,
  v.check((m) => getFluidTotal(m) <= moduleLimits.holdup + 1e-5),
)
const item = v.pipe(v.string(), v.guard(isItemId))
const record = v.object({
  id: v.pipe(num, v.safeInteger(), v.minValue(0), v.maxValue(COLS * ROWS - 1)),
  purity: v.optional(v.record(v.picklist(['0', '1', '2', '3']), v.pipe(num, v.minValue(1), v.maxValue(100)))),
  closed: v.optional(v.pipe(num, v.safeInteger(), v.minValue(0), v.maxValue(15))),
  expander: v.optional(v.boolean()),
  sealBar: bar,
  cell: v.optional(
    v.object({
      electrolysis: v.boolean(),
      divided: v.boolean(),
      splitGas: v.optional(gas),
    }),
  ),
  film: v.optional(
    v.object({
      film: v.picklist(Object.keys(films) as (keyof typeof films)[]),
      area: v.pipe(num, v.minValue(0.25), v.maxValue(moduleLimits.maxArea)),
      permeate: pool,
      residue: pool,
      permeateTemp: v.optional(temperature),
      residueTemp: v.optional(temperature),
      permeateBar: bar,
      residueBar: bar,
    }),
  ),
  assembly: v.optional(
    v.object({
      buffer: v.record(item, v.pipe(num, v.safeInteger(), v.minValue(0), v.maxValue(256))),
      bufferTemps: v.record(item, v.pipe(v.array(temperature), v.maxLength(256))),
      bufferMats: v.optional(v.record(item, v.pipe(v.array(v.nullable(innerMaterial)), v.maxLength(256)))),
      progress: v.pipe(num, v.minValue(0), v.maxValue(1)),
      crafting: v.boolean(),
      outputItem: v.nullable(item),
      outputMat: v.nullish(innerMaterial),
      outputTemp: temperature,
    }),
  ),
})
type RecordState = v.InferOutput<typeof record>
const records = v.pipe(v.array(record), v.maxLength(COLS * ROWS))

function tagged(mat?: Material | null): boolean {
  return (
    !!mat &&
    (mat.origin !== undefined || mat.sealBar !== undefined || !!mat.items?.some((s) => tagged(s.mat)))
  )
}

// A package can still be travelling after its producing machine is gone.
function carriesTag(b: Building) {
  if ('item' in b && tagged(b.item?.mat)) return true
  if ('outputMat' in b && tagged(b.outputMat)) return true
  if ('activeMat' in b && tagged(b.activeMat)) return true
  if (b.type === 'merger' && Object.values(b.inSlots).some((s) => tagged(s?.mat))) return true
  const marked = (piece: { mat?: Material | null }) => tagged(piece.mat)
  if ('buf' in b && b.buf.some(marked)) return true
  if ('outQueue' in b && b.outQueue.some(marked)) return true
  if ('syncQueue' in b && b.syncQueue.some(marked)) return true
  if ('outputQueue' in b && b.outputQueue.some(marked)) return true
  if ('solids' in b && b.solids.some(marked)) return true
  if ('items' in b && b.items.some(marked)) return true
  return false
}

// Absence of a record means original behaviour. This lets the older
// encoders stay byte compatible even after opening and re-saving an old map.
export function saveModules(world: WorldState) {
  const data: RecordState[] = []
  let taggedItems = false
  for (const [y, row] of world.grid.entries())
    for (const [x, b] of row.entries()) {
      if (!b) continue
      if (!taggedItems) taggedItems = carriesTag(b)
      if (b.legacy || !isBuildable(b.type)) continue
      if (
        !versionedDevices.has(b.type) &&
        b.type !== 'membrane' &&
        !(b.type === 'turbine' && b.expander) &&
        !b.minPurity &&
        !b.closedMask
      )
        continue
      const r: RecordState = { id: y * COLS + x, purity: b.minPurity, closed: b.closedMask || undefined }
      if (b.type === 'membrane') {
        const { film, area, permeate, residue, permeateTemp, residueTemp, permeateBar, residueBar } = b
        r.film = { film, area, permeate, residue, permeateTemp, residueTemp, permeateBar, residueBar }
      } else if (b.type === 'cell')
        r.cell = {
          electrolysis: b.cellMode === 'electrolysis',
          divided: b.divided !== false,
          splitGas: b.splitGas,
        }
      else if (b.type === 'turbine' || b.type === 'hydro_turbine') r.expander = b.expander
      else if (b.type === 'bottler') r.sealBar = b.sealBar
      else if (b.type === 'assembler') {
        const { buffer, bufferTemps, bufferMats, progress, crafting, outputItem, outputTemp, outputMat } = b
        r.assembly = {
          buffer,
          bufferTemps,
          bufferMats,
          progress,
          crafting,
          outputItem,
          outputTemp,
          outputMat,
        }
      }
      data.push(r)
    }
  return data.length || taggedItems ? data : undefined
}

export function restoreModules(game: GameState, raw: unknown) {
  const seen = new Set<number>()
  for (const r of v.parse(records, raw)) {
    if (seen.has(r.id)) throw new Error('重复的设备配置')
    seen.add(r.id)
    const b = game.world.grid[Math.floor(r.id / COLS)]?.[r.id % COLS]
    if (!b || b.type === 'placeholder') continue // map generation can omit a building on a blocked tile
    if (!isBuildable(b.type)) throw new Error('旧设备不支持新版配置')
    delete b.legacy
    if (r.purity) {
      b.minPurity = {}
      for (const [k, n] of Object.entries(r.purity)) if (n !== undefined) b.minPurity[Number(k)] = n
    }
    if (r.closed) b.closedMask = r.closed
    if (b.type === 'membrane' && r.film) Object.assign(b, r.film)
    if (b.type === 'cell' && r.cell) {
      if (r.cell.electrolysis) b.cellMode = 'electrolysis'
      b.divided = r.cell.divided
      b.splitGas = r.cell.splitGas
    }
    if (b.type === 'turbine' || b.type === 'hydro_turbine') b.expander = r.expander
    if (b.type === 'regulator') b.throttle = true
    if (b.type === 'intake' && b.blowMode !== 'env') b.blowMode = 'mixed'
    if (b.type === 'bottler') b.sealBar = r.sealBar
    if (b.type === 'assembler' && r.assembly) {
      if (r.assembly.outputItem && r.assembly.outputItem !== b.recipe) throw new Error('组装产物与工装不符')
      Object.assign(b, r.assembly)
    }
  }
}
