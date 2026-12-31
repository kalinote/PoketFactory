import type { AirFlow } from '@/core/types/air'
import type { Building, Snapshot } from '@/core/types/building'
import type { GameState, Parcel, WorldState } from '@/core/types/game'
import type { LiquidCell, LiquidCurrent, Panel, Space } from '@/core/types/space'
import { studyReading, displayStudy } from '@/progression/engineering'
import { COLS } from '@/data/balance'
import { reactionReadings, displayReadings } from '@/simulation/space/chemistry'
import { ground } from '@/world/space/geometry'
import { occupiedLevels } from '@/world/space/levels'
import { Writer, Reader, Rows } from './packet'

// The renderer retains the same grid, panel, machine and inspector
// identities. Commands replace topology only at a version boundary.
function replace<T extends object>(current: T, next: T) {
  for (const k in current) if (!Object.hasOwn(next, k)) delete current[k]
  Object.assign(current, next)
}

// Editors may be open across many samples. A live manual override or
// acknowledgement must still write to the control they are displaying.
function equipment(current: Building | Panel, next: Building | Panel) {
  if ('control' in current && 'control' in next && current.control && next.control) {
    replace(current.control, next.control)
    next.control = current.control
  }
  replace(current, next)
}

type Field = 'envTempGrid' | 'envWindBoost' | 'envWindDir'
const fields: Field[] = ['envTempGrid', 'envWindBoost', 'envWindDir']
class Floor {
  indices: number[] = []
  private grids: Float64Array[] = []
  private power: WorldState['powerState']
  private tails: (Snapshot | undefined)[] = []
  constructor(w: WorldState) {
    this.power = w.powerState
    for (let y = 0; y < w.grid.length; y++) {
      const row = w.grid[y]!
      for (let x = 0; x < row.length; x++)
        if (row[x]) {
          this.indices.push(y * COLS + x)
          this.tails.push(row[x]!._hist?.at(-1))
        }
    }
    for (const k of fields) {
      const grid = new Float64Array(w[k].length * COLS)
      for (let i = 0; i < w[k].length; i++) grid.set(w[k][i]!, i * COLS)
      this.grids.push(grid)
    }
  }
  write(w: WorldState, out: Writer) {
    for (let k = 0; k < fields.length; k++) {
      const data = w[fields[k]!]
      let before = this.grids[k]!
      if (before.length !== data.length * COLS) {
        this.grids[k] = before = new Float64Array(data.length * COLS)
        before.fill(NaN)
      }
      const pos = out.mark()
      let count = 0,
        i = 0
      for (const row of data)
        for (let x = 0; x < row.length; x++, i++) {
          const n = row[x]!
          if (Object.is(n, before[i])) continue
          out.word(i)
          out.word(n)
          count++
          before[i] = n
        }
      out.set(pos, count)
    }
    // A sample is immutable. The chart appends at 1 Hz and drops the
    // oldest point at capacity. Use the last *object*, not a timestamp,
    // to find the retained suffix even on a wrap or an empty history.
    const machines: Building[] = []
    for (let j = 0; j < this.indices.length; j++) {
      const i = this.indices[j]!
      const b = w.grid[Math.floor(i / COLS)]![i % COLS]!
      const h = b._hist
      if (h?.length) {
        const tail = this.tails[j]
        const kept = tail ? h.lastIndexOf(tail) + 1 : 0
        out.word(kept)
        machines.push({ ...b, _hist: h.slice(kept) })
      } else {
        out.word(0)
        machines.push(b)
      }
      this.tails[j] = h?.at(-1)
    }
    // Power graphs are replaced as a unit on recomputation. Their nodes
    // refer back to the grid, including all of the chart histories.
    const power = this.power === w.powerState ? undefined : w.powerState
    this.power = w.powerState
    return {
      level: w.level,
      machines,
      indices: this.indices,
      power,
      mixing: w.mixingTime,
      heights: fields.map((k) => w[k].length),
    }
  }
}
function applyFloor(w: WorldState, info: ReturnType<Floor['write']>, reader: Reader) {
  if (w.level !== info.level) throw Error('unexpected floor')
  for (let k = 0; k < fields.length; k++) {
    const data = w[fields[k]!]
    while (data.length < info.heights[k]!) data.push(new Array<number>(COLS))
    for (let n = reader.word(); n > 0; n--) {
      const i = reader.word()
      data[Math.floor(i / COLS)]![i % COLS] = reader.word()
    }
  }
  for (let n = 0; n < info.indices.length; n++) {
    const i = info.indices[n]!,
      local = w.grid[Math.floor(i / COLS)]![i % COLS]
    if (!local) throw Error('missing machine')
    const next = info.machines[n]!
    const kept = reader.word()
    if (kept) {
      const history = local._hist
      if (!history || history.length < kept || !next._hist) throw Error('missing chart sample')
      if (kept < history.length) history.splice(0, history.length - kept)
      if (next._hist.length) history.push(...next._hist)
      next._hist = history
    }
    equipment(local, next)
  }
  if (info.power) {
    w.powerState = info.power
    for (const net of w.powerState.networks) for (const node of net.nodes) node.b = w.grid[node.y]![node.x]!
  }
  w.mixingTime = info.mixing
}

const staticFields = new Set<keyof Space>([
  'scale',
  'posts',
  'joints',
  'hydrology',
  'levels',
  'changed',
  'replacedRocks',
  'panels',
  'liquids',
  'phaseLimit',
  'flows',
  'currents',
  'phaseRates',
])
function dynamics(s: Space) {
  const data: Partial<Space> = {}
  for (const k of Object.keys(s) as (keyof Space)[]) {
    if (staticFields.has(k)) continue
    // Reserve the key in insertion order. Momentum values travel losslessly
    // in the transferable buffer, including negative channel IDs.
    Object.assign(data, { [k]: k === 'momentum' ? undefined : s[k] })
  }
  return data
}
function applyDynamics(s: Space, data: Partial<Space>) {
  for (const k of Object.keys(s) as (keyof Space)[]) {
    if (!staticFields.has(k) && !Object.hasOwn(data, k)) delete s[k]
  }
  for (const k of Object.keys(data) as (keyof Space)[]) {
    if (k === 'momentum') s.momentum ??= new Map()
    else Object.assign(s, { [k]: data[k] })
  }
}

export class Projector {
  private floors: Floor[]
  private liquids = new Rows<LiquidCell>((v) => (v.layers.length === 1 ? v.layers[0]!.temp : NaN))
  private gases = new Rows<Parcel>()
  private currents = new Rows<LiquidCurrent>()
  private flows = new Rows<AirFlow>()
  private walls = new Map<number, { temp: number; heat?: number; other?: number }>()
  constructor(g: GameState) {
    this.floors = occupiedLevels(g.world).map((w) => new Floor(w))
    const w = ground(g.world)
    for (const [key, p] of w.space.panels)
      if (p.fitting === 'wall') this.walls.set(key, { temp: p.temp, heat: p.heat, other: p.otherHeat })
    const scratch = new Writer()
    const prime = () => {}
    this.liquids.write(w.space.liquids, scratch, prime)
    this.gases.write(w.media, scratch, prime)
    this.currents.write(w.space.currents, scratch, prime)
    this.flows.write(w.atmosphere.flows, scratch, prime)
  }
  publish(g: GameState, recycled?: ArrayBuffer) {
    const w = ground(g.world),
      s = w.space,
      a = w.atmosphere
    const writer = new Writer(recycled)
    this.liquids.write(s.liquids, writer, (v) => writer.liquid(v))
    this.gases.write(w.media, writer, (v) => writer.gas(v))
    this.currents.write(s.currents, writer, (v) => writer.reading(v))
    this.flows.write(a.flows, writer, (v) => writer.reading(v))
    writer.numbers(s.flows)
    writer.numbers(s.phaseRates)
    writer.numbers(s.momentum)
    const panels: [number, Panel][] = []
    const count = writer.mark()
    let changed = 0
    for (const [key, p] of s.panels) {
      const previous = this.walls.get(key)
      if (!previous) {
        panels.push([key, p])
        continue
      }
      if (
        Object.is(previous.temp, p.temp) &&
        Object.is(previous.heat, p.heat) &&
        Object.is(previous.other, p.otherHeat)
      )
        continue
      if (p.heat === undefined || p.otherHeat === undefined) panels.push([key, p])
      else {
        changed++
        writer.word(key)
        writer.word(p.temp)
        writer.word(p.heat)
        writer.word(p.otherHeat)
        const keys = previous.heat === undefined ? Object.keys(p) : undefined
        writer.word(keys && keys.indexOf('otherHeat') < keys.indexOf('heat') ? 1 : 0)
      }
      previous.temp = p.temp
      previous.heat = p.heat
      previous.other = p.otherHeat
    }
    writer.set(count, changed)
    const floors = occupiedLevels(w).map((plane, i) => this.floors[i]!.write(plane, writer))
    return {
      packet: writer.finish(),
      floors,
      panels,
      publishedAt: performance.timeOrigin + performance.now(),
      dynamics: dynamics(s),
      limits: s.phaseLimit,
      boundaries: s.hydrology?.boundaries,
      readings: reactionReadings(g),
      air: { jets: a.jets, events: a.events, clock: a.clock, imported: a.imported, exported: a.exported },
      boundaryFlow: w.boundaryFlow,
      economy: g.economy,
      progress: g.progress,
      studies: g.progress.studies?.map(studyReading),
      runtime: {
        beltAnimTime: g.runtime.beltAnimTime,
        telemetryAccum: g.runtime.telemetryAccum,
        telemetrySec: g.runtime.telemetrySec,
      },
    }
  }
}
export type Delta = ReturnType<Projector['publish']>
export function applyDelta(g: GameState, d: Delta) {
  const w = ground(g.world),
    s = w.space
  const r = new Reader(d.packet)
  r.update(s.liquids, () => r.liquid())
  r.update(w.media, () => r.gas())
  r.update(s.currents, () => r.reading<LiquidCurrent>())
  r.update(w.atmosphere.flows, () => r.reading<AirFlow>())
  applyDynamics(s, d.dynamics)
  r.numbers(s.flows)
  r.numbers(s.phaseRates)
  r.numbers(s.momentum ?? new Map())
  for (let n = r.word(); n > 0; n--) {
    const p = s.panels.get(r.word())!
    p.temp = r.word()
    const heat = r.word(),
      other = r.word()
    if (r.word()) p.otherHeat = other
    p.heat = heat
    p.otherHeat = other
  }
  for (const [k, values] of d.panels) equipment(s.panels.get(k)!, values)
  for (const plane of d.floors) applyFloor(plane.level ? s.levels.get(plane.level)! : w, plane, r)
  r.finish()
  if (s.hydrology && d.boundaries) s.hydrology.boundaries = d.boundaries
  s.phaseLimit = d.limits
  Object.assign(w.atmosphere, d.air)
  Object.assign(w.boundaryFlow, d.boundaryFlow)
  displayReadings(g, d.readings)
  replace(g.economy, d.economy)
  const studies = d.progress.studies
  if (studies)
    for (let i = 0; i < studies.length; i++) {
      const sample = studies[i]!
      const current = g.progress.studies?.find((p) => p.kind === sample.kind)
      if (current) {
        replace(current, sample)
        studies[i] = current
      }
      displayStudy(studies[i]!, d.studies?.[i])
    }
  replace(g.progress, d.progress)
  Object.assign(g.runtime, d.runtime)
}
