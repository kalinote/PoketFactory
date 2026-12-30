import type { LogicNode } from '@/core/types/automation'
import type { SignalControl, Actuator } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Panel } from '@/core/types/space'
import { occupiedLevels } from '@/world/space/levels'
import { controlPoint, measure, signals, pointName, readingText, needsComponent } from './probes'
import { FLUIDS } from '@/data/fluids'
import { validControl } from './control'

type Bit = boolean | null
export function outputs(g: GameState) {
  const list: (Panel | Actuator)[] = []
  for (const w of occupiedLevels(g.world))
    for (const row of w.grid) for (const b of row) if (b && 'control' in b && b.control) list.push(b)
  for (const p of g.world.space.panels.values()) if (p.control) list.push(p)
  return list
}
export function validateNetwork(nodes: LogicNode[], wires: { end: object; logic: number; trip?: number }[]) {
  const table = new Map(nodes.map((n) => [n.id, n]))
  if (table.size !== nodes.length || nodes.length > 512) throw Error('条件重复或过多')
  const used = new Set<object>()
  for (const w of wires) {
    if (used.has(w.end)) throw Error('执行端已有指令')
    used.add(w.end)
    if (!table.has(w.logic) || (w.trip !== undefined && !table.has(w.trip))) throw Error('找不到输出节点')
  }
  const visiting = new Set<number>(),
    done = new Set<number>()
  function visit(n: LogicNode) {
    if (done.has(n.id)) return
    if (visiting.has(n.id)) throw Error('条件 ' + n.id + ' 出现组合环 · 请加延时或保持')
    visiting.add(n.id)
    const count = { test: 0, not: 1, valid: 1, delay: 1, and: 2, or: 2, hold: 2, greater: 2 }[n.op]
    if (
      !Number.isSafeInteger(n.id) ||
      n.id <= 0 ||
      n.inputs.length !== count ||
      n.inputs.some((k) => !table.has(k))
    )
      throw Error('条件 ' + n.id + ' 接线无效')
    if (n.op === 'test') {
      const c = n.sensor
      if (
        !c?.probe ||
        c.logic ||
        c.trip ||
        !validControl(c) ||
        (needsComponent(c.signal) && (!c.component || !FLUIDS[c.component]))
      )
        throw Error('条件 ' + n.id + ' 量程或组分无效')
    } else if (n.sensor) throw Error('逻辑节点不能附带测点')
    if (n.op === 'greater') {
      const [a, b] = n.inputs.map((k) => table.get(k)?.sensor)
      if (!a || !b || a.signal !== b.signal)
        throw Error('条件 ' + n.id + ' 需要两项同类量，不能混用单位或基准')
    }
    if (n.op === 'delay' && (!(n.seconds! > 0 && n.seconds! <= 3600) || (n.elapsed ?? 0) > n.seconds!))
      throw Error('持续时间应大于 0 且不超过 3600 秒')
    if (n.op !== 'hold' && n.op !== 'delay') for (const id of n.inputs) visit(table.get(id)!)
    visiting.delete(n.id)
    done.add(n.id)
  }
  nodes.forEach(visit)
}
export function dependencies(nodes: LogicNode[], ...roots: (number | undefined)[]) {
  const index = new Map(nodes.map((n) => [n.id, n]))
  const keys = new Set(roots)
  for (const id of keys) if (id) for (const k of index.get(id)?.inputs ?? []) keys.add(k)
  return nodes.filter((n) => keys.has(n.id))
}
export function prune(g: GameState) {
  const nodes = g.world.space.nodes
  if (nodes)
    g.world.space.nodes = dependencies(
      nodes,
      ...outputs(g).flatMap((b) => [b.control?.logic, b.control?.trip]),
    )
}
export function logicSnapshot(g: GameState, nodes: LogicNode[], dt: number) {
  const table = new Map(nodes.map((n) => [n.id, n]))
  const values = new Map<number, Bit>(),
    numbers = new Map<number, number | null>(),
    notes = new Map<number, string>()
  const timers = new Map<number, number>()
  // Memory nodes break feedback. Read their old values while calculating all next states.
  for (const n of nodes) {
    const c = n.sensor
    if (c) {
      const p = controlPoint(c, 0),
        r = measure(g, p, c.signal, c.component)
      const v = r.value === null ? null : (c.resume ?? r.value)
      numbers.set(n.id, v)
      const bit = v === null ? null : v >= c.high ? c.above : v <= c.low ? !c.above : c.running
      values.set(n.id, bit)
      notes.set(
        n.id,
        pointName(g, p) +
          ' · ' +
          signals[c.signal].name +
          ' ' +
          (v === null ? (r.reason ?? '无效') : readingText(c.signal, v)),
      )
    } else if (n.op === 'hold' || n.op === 'delay') values.set(n.id, n.value ?? false)
  }
  function read(id: number): Bit {
    if (values.has(id)) return values.get(id)!
    const n = table.get(id)
    if (!n) return null
    const a = read(n.inputs[0]!),
      b = n.inputs.length > 1 ? read(n.inputs[1]!) : null
    let value: Bit = null
    switch (n.op) {
      case 'not':
        value = a === null ? null : !a
        break
      case 'valid':
        value = a !== null
        break
      case 'and':
        value = a === false || b === false ? false : a === null || b === null ? null : true
        break
      case 'or':
        value = a === true || b === true ? true : a === null || b === null ? null : false
        break
      case 'greater': {
        const [x, y] = n.inputs.map((k) => numbers.get(k))
        value = x == null || y == null ? null : x > y
        break
      }
    }
    values.set(id, value)
    return value
  }
  const next = new Map<number, Bit>()
  for (const n of nodes)
    if (n.op === 'delay' || n.op === 'hold') {
      const a = read(n.inputs[0]!)
      if (n.op === 'delay') {
        const t = a ? Math.min((n.elapsed ?? 0) + dt, n.seconds!) : 0
        timers.set(n.id, t)
        next.set(n.id, a === null ? null : t + 1e-9 >= n.seconds!)
      } else {
        const reset = read(n.inputs[1]!)
        next.set(
          n.id,
          a === true ? true : a === null || reset === null ? null : reset ? false : (n.value ?? false),
        )
      }
    }
  for (const n of nodes) if (!n.sensor) values.delete(n.id)
  for (const [id, v] of next) values.set(id, v)
  for (const n of nodes) read(n.id)
  function decide(c: SignalControl) {
    const linked = dependencies(nodes, c.logic, c.trip)
    // A validity check explicitly consumes the invalid state. Any other
    // path from a missing sensor remains a mandatory safety dependency.
    const needed = new Set([c.logic, c.trip])
    for (const id of needed) {
      const n = id ? table.get(id) : undefined
      if (n && n.op !== 'valid') for (const k of n.inputs) needed.add(k)
    }
    const broken = linked.find((n) => needed.has(n.id) && n.sensor && numbers.get(n.id) === null)
    const request = read(c.logic!)
    const trip = !!c.trip && (read(c.trip) !== false || !!broken)
    const failed = !!broken || request === null
    const locked = !!c.locked || trip
    const running = !failed && !locked && (c.manual ? (c.override ?? c.running) : request === true)
    const why =
      broken ??
      dependencies(nodes, trip ? c.trip : c.logic).find(
        (n) => n.sensor && read(n.id) === (trip || request),
      ) ??
      linked.find((n) => n.sensor)
    const reason =
      (locked
        ? '保护锁定'
        : failed
          ? '测点失效'
          : c.manual
            ? '手动接管'
            : running
              ? '允许运行'
              : '等待条件') +
      ' · ' +
      (why ? notes.get(why.id) : '等待输入')
    return { running, locked, failed, trip, reason }
  }
  function commit() {
    for (const n of nodes) {
      const bit = read(n.id)
      if (n.sensor) {
        n.sensor.resume = undefined
        if (bit !== null) n.sensor.running = bit
      } else if (n.op === 'delay' || n.op === 'hold') {
        if (bit !== null || n.op === 'delay') n.value = bit
        if (n.op === 'delay') n.elapsed = timers.get(n.id)
      }
    }
  }
  return { read, numbers, notes, timers, decide, commit }
}
export function acknowledge(g: GameState, c: SignalControl) {
  const state = logicSnapshot(g, g.world.space.nodes ?? [], 0).decide(c)
  if (state.trip || state.failed) return false
  c.locked = false
  return true
}
