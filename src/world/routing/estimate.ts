import { isContainer } from '@/buildings/guards'
import { isPipeType, isStopped } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import { DIRECTIONS } from '@/core/directions'
import type { GameState } from '@/core/types/game'
import {
  DX,
  DY,
  MAX_PIPE_BRIDGES,
  P_ATM_BAR,
  PIPE_LIQUID_RATE_LS,
  PUMP_RATE_LS,
  STEAM_TRAP_RATE_LS,
} from '@/data/balance'
import { METRIC } from '@/data/scale'
import { vessels } from '@/data/vessels'
import { dischargePoint } from '@/simulation/environment/media'
import { pumpHead, pressureAlong, pipeSpan } from '@/simulation/fluid/head'
import { columnState } from '@/simulation/hydraulics/graph'
import { noFeedReason, socketBlock, socketFeed, socketGauge } from '@/simulation/hydraulics/socket'
import { hydraulic, liquidHead, mobility } from '@/simulation/fluid/liquids'
import { externalIntake, pumpSample } from '@/simulation/space/matter'
import {
  adjacent,
  buildingAt,
  FACES,
  heightOf,
  liquidAt,
  opposite,
  panelAt,
  planarPortFree,
  siteOf,
} from '../space/geometry'
import { atLevel } from '../space/levels'
import { jointDirection } from '../space/lines'
import type { Order } from './order'
import { direction } from './profile'

// A powered pump and an identified source give a meaningful flow estimate.
// Never guess a fluid, initial pressure or hidden pipe from a map column.
function source(g: GameState, id: number) {
  const w = g.world,
    s = w.space
  const pump = buildingAt(w, id)
  if (pump?.type === 'pump') return { id, pump, skip: 1 }
  for (const d of DIRECTIONS) {
    const near = adjacent(s, id, d)
    const b = buildingAt(w, near)
    if (b?.type !== 'pump' || b.dir !== opposite[d] || !planarPortFree(s, id, d)) continue
    const p = panelAt(s, id, d)
    if (p && (p.fitting !== 'pipe' || !p.opening)) continue
    return { id: near, pump: b, skip: 0 }
  }
  return undefined
}

export function estimatePressure(g: GameState, order: Order) {
  if (order.error || order.ids.length < 2 || ![...order.changes.values()].some((b) => isPipeType(b.type)))
    return
  let ids = order.ids
  const first = source(g, ids[0]!),
    last = source(g, ids.at(-1)!)
  if (!!first === !!last) return
  if (last) ids = [...ids].reverse()
  const { id, pump, skip } = (first ?? last)!
  const w = g.world,
    s = w.space
  const sample = pumpSample(w, id).sample
  const map = sample?.fluids ?? externalIntake(s, id)?.fractions ?? pump.lastFractions
  if (!map || !hydraulic(map).liters) return
  if (isStopped(pump)) return { warning: '泵已停机', limit: id }
  if (!pump.powered || !pump.powerRatio) return { warning: '供电不足', limit: id }
  const path = ids.slice(skip)
  const end = path.at(-1)!,
    receiver = buildingAt(w, end)
  const outlet = receiver?.type === 'steam_trap'
  let back = 0
  if (outlet) {
    const { x, y, z } = siteOf(end),
      d = receiver.dir
    const point = dischargePoint(atLevel(g, z), x + DX[d], y + DY[d])
    if (point) back = point.head - P_ATM_BAR
    else {
      const target = buildingAt(w, adjacent(s, end, d))
      if (isContainer(target)) back = target.pressure
    }
  } else if (receiver && isContainer(receiver) && !order.changes.has(end)) back = receiver.pressure
  const socket = s.scale === METRIC ? panelAt(s, id, pump.dir) : undefined
  if (socket && (socket.fitting !== 'pipe' || !socket.opening)) return { warning: '接口已关闭', limit: id }
  let flow = Math.min(
    PUMP_RATE_LS * pump.powerRatio * (socket?.opening ?? 1) * Math.min(1, mobility(hydraulic(map).viscosity)),
    outlet ? STEAM_TRAP_RATE_LS : Infinity,
  )
  // A downstream restriction limits the whole series, including the
  // pressure losses paid upstream. Collect the spans before integration.
  const spans: { id: number; dz: number; lossLength: number; maxBar: number }[] = []
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!
    let b = path[i]!
    let bridges = 0
    while ((order.changes.get(b) ?? buildingAt(w, b))?.type === 'bridge') {
      if (i + 1 >= path.length || ++bridges > MAX_PIPE_BRIDGES) return
      b = path[++i]!
    }
    const left = order.changes.get(a) ?? buildingAt(w, a),
      right = order.changes.get(b) ?? buildingAt(w, b)
    if (!isContainer(left)) return
    if (!isContainer(right)) break
    const d = jointDirection(a, b) ?? direction(siteOf(a), siteOf(b))
    const opening = panelAt(s, a, d)?.opening ?? 1
    if (
      !opening ||
      isPortClosed(left, d) ||
      isPortClosed(right, opposite[d]) ||
      (left.type === 'valve' && (!left.open || left.dir !== d || (left.flowRate ?? 1) <= 0)) ||
      (right.type === 'valve' && (!right.open || right.dir !== d || (right.flowRate ?? 1) <= 0))
    )
      return { warning: '接口已关闭', limit: left.type === 'valve' || isPortClosed(left, d) ? a : b }
    const dz = heightOf(b) - heightOf(a)
    const { lossLength, section } = pipeSpan(s, d, dz, left, right, opening, bridges)
    if (s.scale === METRIC) flow = Math.min(flow, PIPE_LIQUID_RATE_LS * section)
    spans.push({ id: b, dz, lossLength, maxBar: vessels[right.type].maxBar })
  }
  let pressure = pumpHead(pump.powerRatio),
    min = pressure
  let lowest = path[0]!
  for (const { id: segment, dz, lossLength, maxBar } of spans) {
    pressure = pressureAlong(map, pressure, dz, flow, lossLength)
    if (pressure > maxBar) return { warning: '低点超过耐压', limit: segment }
    if (pressure < min) lowest = segment
    min = Math.min(min, pressure)
  }
  return {
    flow,
    remaining: pressure - back,
    limit: min <= 0 ? lowest : pressure <= back ? end : undefined,
    warning: min <= 0 ? '最高点缺压' : pressure <= back ? '出口背压过高' : undefined,
  }
}

// A survey may know the geometry before there is a source. Draw the crest
// even then, but never label an unknown fluid as water or guess a flow rate.
interface HeadSurvey {
  highest: number
  limit?: number
  warning?: string
  available?: number
  remaining?: number
  flow?: number
}
export function routeHead(g: GameState, o: Order): HeadSurvey | undefined {
  if (o.error || !o.ids.length || ![...o.changes.values()].some((b) => isPipeType(b.type))) return
  const highest = o.ids.reduce((a, b) => (heightOf(b) > heightOf(a) ? b : a))
  const powered = estimatePressure(g, o)
  if (powered && !powered.warning) return { highest, ...powered }
  const s = g.world.space
  function sockets(id: number) {
    return FACES.flatMap((d) => {
      const p = panelAt(s, id, d)
      return p && p.cell !== id && (p.fitting === 'tap' || p.fitting === 'inlet' || p.fitting === 'outlet')
        ? [p]
        : []
    })
  }
  const first = o.ids[0]!,
    last = o.ids.at(-1)!
  const ports = [...new Set([first, last])].flatMap((id) => sockets(id).map((p) => ({ id, p })))
  const feeds = ports
    .flatMap(({ id, p }) => {
      const from = socketFeed(g, p)
      return from ? [{ id, from, p, total: from.gauge + heightOf(id) * liquidHead(from.fluids) }] : []
    })
    .sort((a, b) => b.total - a.total)
  const src = feeds[0]
  if (!src && !powered) {
    // A dry gas outlet is valid in a steam line. Diagnose only a dedicated
    // liquid socket or an outlet on a vessel that actually contains liquid.
    const dry = ports.find(
      ({ p }) => p.fitting === 'tap' || (p.fitting === 'outlet' && liquidAt(s, p.cell) > 0),
    )
    if (dry) return { highest, limit: dry.id, warning: noFeedReason(g, dry.p) }
  }
  if (!src || (powered && powered.warning !== '供电不足' && powered.warning !== '泵已停机'))
    return { highest, ...powered }
  const { from } = src
  const gravity = liquidHead(from.fluids)
  const path = src.id === first ? o.ids : o.ids.slice().reverse()
  const end = path.at(-1)!
  const targets = ports.filter(({ id, p }) => id === end && p !== src.p && p.fitting !== 'outlet')
  const target = targets.find(({ p }) => !socketBlock(g, p))?.p
  if (!target && targets.length) return { highest, limit: end, warning: socketBlock(g, targets[0]!.p) }
  const tail = target ? socketGauge(g, target, from.fluids) : undefined
  const available = tail === undefined ? undefined : src.total - gravity * heightOf(end) - tail
  for (const id of path) {
    const b = o.changes.get(id) ?? buildingAt(g.world, id)
    if (!isContainer(b)) continue
    if (b.type === 'valve' && (!b.open || !b.flowRate)) return { highest, warning: '接口已关闭', limit: id }
    const { gas, filled } = columnState(b)
    if (gas >= 1e-6) return { highest, warning: '积气 · 先排气', limit: id }
    if (!filled && src.total - gravity * heightOf(id) <= 0)
      return { highest, warning: '未充液 · 先灌注', limit: id }
  }
  if (available !== undefined && available <= 0) return { highest, warning: '尾水背压抵消落差', limit: end }
  return { highest, available }
}
