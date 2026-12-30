import { isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { getTankStats } from '@/buildings/tanks'
import type { Building, Position, Probe, Signal, SignalControl } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Panel } from '@/core/types/space'
import { COLS, ROWS, P_ATM_BAR } from '@/data/balance'
import { BUILDING_NAMES } from '@/data/buildings'
import { faceNames, fittings, formatLevel } from '@/data/structure'
import {
  MAX_HEIGHT,
  buildingAt,
  cellId,
  cellVolume,
  depositAt,
  gasVolume,
  inside,
  liquidAt,
  panelAt,
  solid,
} from '@/world/space/geometry'
import { atLevel, occupiedLevels } from '@/world/space/levels'
import { readAir } from '../environment/air'
import { surface } from '../space/liquid'
import { FLUIDS } from '@/data/fluids'
import { innerPressure, portView } from '../hydraulics/inspection'
import { sampleLiquid } from '../space/matter'
import { getFluidCap, getLiquidTotal } from './properties'

export type Point = Probe & Position
export type Reading = { value: number | null; reason?: string }
const gauge = { min: -P_ATM_BAR, max: 500, low: 0.05, high: 0.15 }
const temp = { unit: '°C', min: -273.15, max: 10000, low: 20, high: 25 }
const level = { unit: 'm', min: -32, max: 33, low: 1, high: 1.8 }
const flow = { min: -1e7, max: 1e7, low: 1, high: 10 }
export const signals = {
  temperature: { name: '设备 / 壁温', ...temp },
  pressure: { name: '表压', unit: 'bar', ...gauge },
  absolute: { name: '绝压', unit: 'bar', ...gauge, min: 0, low: 1.06325, high: 1.16325 },
  level: { name: '充满率', unit: '%', min: 0, max: 100, low: 20, high: 80 },
  depth: { name: '探头液深', ...level, min: 0, max: 65 },
  surface: { name: '液面标高', ...level },
  liquidTemp: { name: '接触液温', ...temp },
  airTemp: { name: '气温', ...temp },
  headspace: { name: '顶部气体绝压', unit: 'bar', min: 0, max: 500, low: 1, high: 1.5 },
  liquidFlow: { name: '液体流量', unit: 'L/s', ...flow },
  fraction: { name: '组分体积分数', unit: '%', min: 0, max: 100, low: 10, high: 50 },
  differential: { name: '面内外压差', unit: 'bar', ...gauge, min: -500 },
  componentLiquid: { name: '组分净流量 · 液', unit: 'L/s', ...flow },
  componentGas: { name: '组分净流量 · 气', unit: 'SL/s', ...flow },
  gasFlow: { name: '气体流量', unit: 'SL/s', ...flow },
} satisfies Record<
  Signal,
  { name: string; unit: string; min: number; max: number; low: number; high: number }
>

export const isFlow = (signal: Signal) =>
  signal === 'liquidFlow' || signal === 'gasFlow' || signal === 'componentLiquid' || signal === 'componentGas'
export function readingText(signal: Signal, v: number) {
  return (
    (v > 0 && isFlow(signal) ? '+' : '') +
    Number(v.toFixed(signals[signal].unit === 'bar' || signals[signal].unit === 'm' ? 5 : 2)) +
    ' ' +
    signals[signal].unit
  )
}
export function controlPoint(c: SignalControl, z: number): Point {
  return { x: c.x, y: c.y, ...(c.probe ?? { kind: 'device', z }) }
}
export function targetAt(g: GameState, p: Point) {
  if (!inside(g.world.space, p)) return
  const id = cellId(p.x, p.y, p.z)
  if (p.kind === 'device') return buildingAt(g.world, id) ?? undefined
  if (p.kind === 'panel' && p.face !== undefined) return panelAt(g.world.space, id, p.face)
  return undefined
}

// Identity is assigned only when the player confirms a binding. Include
// dangling references in the sequence so rebuilding at X/Y/Z cannot revive
// an old wire, even after a save/load or undo.
function nextTag(g: GameState) {
  let max = 0
  function check(b: Building | Panel) {
    max = Math.max(max, b.sensorTag ?? 0, 'control' in b ? (b.control?.probe?.tag ?? 0) : 0)
  }
  for (const world of occupiedLevels(g.world))
    for (const row of world.grid) for (const b of row) if (b) check(b)
  for (const panel of g.world.space.panels.values()) check(panel)
  for (const n of g.world.space.nodes ?? []) max = Math.max(max, n.sensor?.probe?.tag ?? 0)
  for (const p of g.world.space.projects ?? [])
    max = Math.max(max, ...p.tags, p.kind === 'guard' ? (p.second ?? 0) : 0)
  return max + 1
}
export function bindProbe(g: GameState, p: Point): Probe {
  const probe: Probe = { kind: p.kind, z: p.z, face: p.face }
  if (p.kind !== 'cell') {
    const target = targetAt(g, p)
    if (!target || (p.tag && target.sensorTag !== p.tag)) throw Error('测点已失效，请重新选取')
    probe.tag = target.sensorTag ??= nextTag(g)
  }
  return probe
}

export function pointName(g: GameState, p: Point) {
  const b = targetAt(g, p)
  const name =
    p.kind === 'cell'
      ? '空间'
      : !b || (p.tag && p.tag !== b.sensorTag)
        ? '测点失效'
        : 'fitting' in b
          ? fittings[b.fitting].name
          : BUILDING_NAMES[b.type]
  const direction = p.face === undefined ? '' : '·' + faceNames[p.face] + '面'
  return `${name}${direction} ${formatLevel(p.z)} (${p.x + 1},${p.y + 1})`
}

export function optionsAt(g: GameState, p: Point): Signal[] {
  if (!inside(g.world.space, p)) return []
  if (p.kind === 'cell')
    return solid(g.world, cellId(p.x, p.y, p.z))
      ? []
      : [
          'depth',
          'surface',
          'liquidTemp',
          'airTemp',
          'pressure',
          'absolute',
          'headspace',
          'liquidFlow',
          'fraction',
        ]
  const b = targetAt(g, p)
  if (!b || (p.tag && b.sensorTag !== p.tag)) return []
  if ('fitting' in b) {
    const list: Signal[] = ['temperature', 'pressure', 'absolute']
    if (b.fitting !== 'wall' && b.fitting !== 'heat') {
      list.unshift('liquidFlow')
      if (b.fitting !== 'tap') list.push('gasFlow')
    }
    if (list.includes('liquidFlow')) list.push('componentLiquid')
    if (list.includes('gasFlow')) list.push('componentGas')
    list.push('differential')
    return list
  }
  if (isChamber(b)) return ['temperature', 'pressure', 'absolute']
  if (isContainer(b))
    return ['level', 'pressure', 'absolute', 'temperature', 'liquidFlow', 'gasFlow', 'fraction']
  if (b.type === 'pump' || b.type === 'steam_trap' || b.type === 'hydro_turbine') return ['liquidFlow']
  if (b.type === 'intake' || b.type === 'vent' || b.type === 'turbine') return ['gasFlow']
  if (b.type === 'heat_exchanger' && b.isolated) return []
  return 'temp' in b && typeof b.temp === 'number' ? ['temperature'] : []
}

function pressure(signal: Signal, abs: number) {
  return { value: signal === 'pressure' ? abs - P_ATM_BAR : abs }
}
export function needsComponent(signal: Signal) {
  return signal === 'fraction' || signal === 'componentGas' || signal === 'componentLiquid'
}
export function measure(g: GameState, p: Point, signal: Signal, component?: string): Reading {
  const w = g.world,
    s = w.space
  const invalid = { value: null, reason: '测点已失效 · 请重新选取' }
  if (!inside(s, p)) return invalid
  const id = cellId(p.x, p.y, p.z)
  if (needsComponent(signal)) {
    const f = component && FLUIDS[component]
    if (!component || !f || !optionsAt(g, p).includes(signal)) return invalid
    const b = targetAt(g, p)
    if (signal !== 'fraction') {
      if (!b || !('fitting' in b) || f.kind !== (signal === 'componentGas' ? 'gas' : 'liquid')) return invalid
      return { value: b.rates?.[component] ?? 0 }
    }
    const stock =
      p.kind === 'cell'
        ? f.kind === 'gas'
          ? gasVolume(w, id) > 1e-7
            ? readAir(g, id).fractions
            : undefined
          : s.liquids.get(id)?.layers.at(-1)?.fluids
        : b && !('fitting' in b) && isContainer(b)
          ? b.fluids
          : undefined
    let total = 0
    if (stock) for (const [key, n] of Object.entries(stock)) if (FLUIDS[key]?.kind === f.kind) total += n
    return total > 1e-10
      ? { value: (100 * (stock?.[component] ?? 0)) / total }
      : { value: null, reason: '无同相样本' }
  }
  if (p.kind === 'cell') {
    if (solid(w, id)) return invalid
    const hasLiquid = liquidAt(s, id) > 1e-8
    const bed = depositAt(s, id)
    if (signal === 'liquidTemp') {
      const layer = sampleLiquid(s, id, bed)
      return layer ? { value: layer.temp } : { value: null, reason: '探头未接触液体' }
    }
    if (signal === 'airTemp')
      return gasVolume(w, id) > 1e-7 ? { value: readAir(g, id).temp } : { value: null, reason: '探头已淹没' }
    if (signal === 'liquidFlow') return { value: -(s.currents.get(id)?.faces?.[p.face ?? 1] ?? 0) || 0 }
    const column = surface(g, id)
    if (signal === 'pressure' || signal === 'absolute') return pressure(signal, column.head)
    if (signal === 'headspace')
      return gasVolume(w, column.id) > 1e-7
        ? { value: column.pressure }
        : { value: null, reason: '顶部无气相' }
    const reason = hasLiquid ? undefined : '探头干燥'
    if (signal === 'depth')
      return { value: hasLiquid ? Math.max(0, column.depth - bed / cellVolume(w, id)) : 0, reason }
    if (signal === 'surface') return { value: hasLiquid ? p.z + column.depth : null, reason }
    return invalid
  }
  const b = targetAt(g, p)
  if (!b || (p.tag && p.tag !== b.sensorTag) || !optionsAt(g, p).includes(signal)) return invalid
  if ('fitting' in b) {
    if (signal === 'temperature') return { value: b.temp }
    if (signal === 'liquidFlow') return { value: b.medium === 'liquid' ? (b.rate ?? 0) : 0 }
    if (signal === 'gasFlow') return { value: b.gasRate ?? (b.medium === 'gas' ? (b.rate ?? 0) : 0) }
    if (solid(w, b.cell)) return invalid
    if (signal === 'differential') {
      const v = portView(g, b)
      return v.outside === undefined
        ? { value: null, reason: '外侧无压力样本' }
        : { value: v.inside - v.outside }
    }
    return pressure(signal, innerPressure(g, b))
  }
  if (isChamber(b))
    return signal === 'temperature' ? { value: b.chamberTemp } : pressure(signal, b.chamberPress + P_ATM_BAR)
  if (signal === 'temperature' && 'temp' in b) return { value: b.temp ?? null }
  if (isContainer(b)) {
    if (signal === 'pressure' || signal === 'absolute') return pressure(signal, b.pressure + P_ATM_BAR)
    if (isFlow(signal))
      return { value: (signal === 'liquidFlow' ? b.faceRates : b.gasFaceRates)?.[p.face ?? b.dir] ?? 0 }
    const cap = isTankBuilding(b) ? getTankStats(atLevel(g, p.z), p.x, p.y).capL : getFluidCap(b.type)
    return { value: Math.min(100, (100 * (getLiquidTotal(b.fluids) + getLiquidTotal(b.held ?? {}))) / cap) }
  }
  if (b.type === 'pump') return { value: b.lastWaterLS ?? 0 }
  if (b.type === 'steam_trap') return { value: b.lastDrainLS }
  if (b.type === 'hydro_turbine') return { value: b.lastFlowLS ?? 0 }
  if (b.type === 'vent') return { value: b.ventRate }
  if (b.type === 'intake' || b.type === 'turbine') return { value: b.lastFlowSLs ?? 0 }
  return invalid
}

// Body 1–9 control indices are fixed. Extended probes use the named
// local / PF 11 representation instead of reinterpreting a historic bit.
export const SIGNAL_LIST: readonly Signal[] = ['temperature', 'pressure', 'level']

export function validControl(c: SignalControl) {
  if (needsComponent(c.signal) && (!c.component || !Object.hasOwn(FLUIDS, c.component))) return false
  const p = c.probe
  if (
    !Object.hasOwn(signals, c.signal) ||
    !Number.isInteger(c.x) ||
    !Number.isInteger(c.y) ||
    c.x < 0 ||
    c.y < 0 ||
    c.x >= COLS ||
    c.y >= ROWS
  )
    return false
  if (p) {
    if (!Number.isInteger(p.z) || Math.abs(p.z) > MAX_HEIGHT) return false
    if (p.kind === 'panel' && p.face === undefined) return false
    if (p.kind !== 'cell' && (!p.tag || !Number.isSafeInteger(p.tag) || p.tag < 1)) return false
    if (p.kind === 'cell' && p.tag !== undefined) return false
    if (p.face !== undefined && (!Number.isInteger(p.face) || p.face < 0 || p.face > 5)) return false
    if (c.average && !isFlow(c.signal)) return false
  } else if (!SIGNAL_LIST.includes(c.signal)) return false
  if (
    (c.remaining ?? 0) > (c.delay ?? 0) ||
    (c.remaining ?? 0) < 0 ||
    (c.delay ?? 0) > 60 ||
    (c.delay ?? 0) < 0
  )
    return false
  if (c.failOpen !== undefined && !(c.failOpen >= 0 && c.failOpen <= 1)) return false
  const { min, max } = signals[c.signal]
  const precision = p ? 1e5 : 10
  return (
    c.low >= min &&
    c.low < c.high &&
    c.high <= max &&
    [c.low, c.high].every((v) => Math.abs(Math.round(v * precision) - v * precision) < 1e-6)
  )
}
