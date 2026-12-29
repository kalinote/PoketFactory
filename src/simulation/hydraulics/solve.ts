import { carryGrains, type Transfer } from '../space/particles'
import { groupOf } from '../fluid/liquids'
import { type GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { P_ATM_BAR } from '@/data/balance'
import { pressureStages } from '@/data/components'
import { liquidRules } from '@/data/phase'
import { vessels } from '@/data/vessels'
import { heightOf, opposite } from '@/world/space/geometry'
import { surfaces } from '@/world/space/sections'
import { readAir, withdrawAir } from '../environment/air'
import { liquidActivity } from '../fluid/balance'
import { addAmounts, hydraulic, liquidHead, mobility } from '../fluid/liquids'
import { getLiquidTotal, syncLegacyFluidFields } from '../fluid/properties'
import { retainedHeat } from '../fluid/solids'
import { gasMeter } from '../space/meter'
import { saturationBar } from '../thermal/phase'
import { mixedTemperature, mixtureCapacity } from '../thermal/physics'
import { primer, receivers, supplies, type Sink, type Supply } from './boundary'
import { pumpFeed } from '../fluid/pump'
import { trackRate } from '../fluid/meter'
import { network, type Circuit, type Edge, type Line, type Node, type Wheel } from './graph'
import { measureSocket, socketFeed, socketHeight } from './socket'

const EPS = 1e-6
const AIR_LOCK = '管路积气 · 在受限段接排气口并灌注'

interface Path {
  n: Node
  edge?: Edge
  prev?: Path
  staticBar: number
  resistance: number
  highest: number
  runners: number
}

function vaporPressure(fluids: Amounts, temp: number) {
  let value = 0
  for (const [key, activity] of Object.entries(liquidActivity(fluids))) {
    const rule = liquidRules.get(key)
    if (rule && activity) value += activity * saturationBar(rule, temp)
  }
  return value
}

function warn(path: Path, reason: string, limit = path.n.id) {
  for (let p: Path | undefined = path; p; p = p.prev) {
    const reading = p.n.pipe.head!
    if (reading.flowLS) continue
    Object.assign(reading, { highest: path.highest, reason, limit })
    p.n.pipe.flowWarning = reason
  }
}

// Move a parcel from every segment, not a copy of the upstream liquid
// teleported straight to the receiver. Processing tail first ensures each
// segment gives up its own species and enthalpy before it is replenished.
function replace(pipe: Line, liters: number, input?: { fluids: Amounts; temp: number }) {
  const left = Math.max(0, 1 - liters / getLiquidTotal(pipe.fluids))
  for (const k in pipe.fluids) {
    if (left) pipe.fluids[k]! *= left
    else delete pipe.fluids[k]
  }
  if (input) {
    const fraction = liters / getLiquidTotal(input.fluids)
    pipe.temp = mixedTemperature(
      pipe.temp,
      pipe.fluids,
      input.temp,
      input.fluids,
      fraction,
      retainedHeat(pipe.frozen) + mixtureCapacity(pipe.held),
    )
    addAmounts(pipe.fluids, input.fluids, fraction)
  }
  syncLegacyFluidFields(pipe)
}

interface Delivery {
  end: Path
  route: Path[]
  sink: Sink
  wheels: number
  resistance: number
  drag: number
}
function order(end: Path, sink: Sink): Delivery {
  const route: Path[] = []
  for (let p: Path | undefined = end; p; p = p.prev) route.push(p)
  const wheels = end.runners + Number(!!sink.wheel)
  const resistance = end.resistance + sink.resistance
  return {
    end,
    sink,
    route,
    wheels,
    resistance,
    drag: resistance / (wheels ? pressureStages.hydro_turbine.lowHeadFlowShare : 1),
  }
}

// The weakest remaining section, counted across all accepted branches.
function capacity(c: Circuit, { end, route, sink }: Delivery, dt: number) {
  const maxWheel = (wheel: Wheel) => pressureStages.hydro_turbine.maxLiquid - c.wheels.get(wheel)!.rate
  let rate = sink.wheel ? Math.min(sink.limit, maxWheel(sink.wheel)) : sink.limit
  for (const p of route) {
    if (p.n.gas >= EPS) return 0
    rate = Math.min(rate, p.n.limit - p.n.used, p.edge?.limit ?? Infinity)
    if (p.edge?.wheel) rate = Math.min(rate, maxWheel(p.edge.wheel))
    rate = Math.min(rate, (p === end && sink.prime ? p.n.room : getLiquidTotal(p.n.pipe.fluids)) / dt)
  }
  return Math.max(0, rate)
}

// Find one discharge pressure for all outlets before spending the
// motor budget. Demand is monotone for a fixed snapshot of the column.
// This keeps a short low-head branch from using all the power at the
// shutoff pressure and starving the next one. No inventory is touched.
function operatePump(g: GameState, c: Circuit, src: Supply, paths: Path[], orders: Delivery[], dt: number) {
  const drive = src.pump
  if (!drive || !orders.length || drive.remainingKW <= EPS) return
  const feed = pumpFeed(g, drive.id, drive.device, dt)
  if (!feed || feed.available <= EPS) return
  const curves = orders.map((o) => ({
    limit: capacity(c, o, dt),
    drag: o.drag,
    lift: src.gauge - o.end.staticBar + o.sink.back,
  }))
  const limit = Math.min(src.limit - (drive.device.lastWaterLS ?? 0), feed.available / dt)
  const exceeds = (bar: number) => {
    let total = 0
    for (const branch of curves) {
      total += Math.min(branch.limit, Math.max(0, bar - branch.lift) / branch.drag)
      if (total > limit || total * bar > 10 * drive.remainingKW) return true
    }
    return false
  }
  if (exceeds(src.gauge)) {
    let lo = 0,
      hi = src.gauge
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) * 0.5
      if (exceeds(mid)) hi = mid
      else lo = mid
    }
    for (const p of paths) {
      const { pipe } = p.n
      const h = pipe.head!
      const own = !h.flowLS && h.availableBar === p.staticBar
      p.staticBar -= src.gauge - lo
      if (own) {
        h.availableBar = p.staticBar
        pipe.pressure = Math.max(-P_ATM_BAR, Math.min(vessels[pipe.type].maxBar, p.staticBar))
      }
    }
    src.gauge = lo
  }
  for (const o of orders) deliver(g, c, src, o, dt)
}

function deliver(g: GameState, c: Circuit, src: Supply, o: Delivery, dt: number) {
  const { end, sink, route, wheels: wheelCount, resistance, drag } = o
  if (src.panel && (src.panel.rate ?? 0) < 0) return
  const available = end.staticBar - sink.back
  if (available <= 1e-7) {
    if (sink.panel && !sink.panel.rate) sink.panel.message = '尾水背压 · 没有可用落差'
    if (sink.prime) warn(end, '高点未灌满 · 请加泵灌注或降低管线')
    else warn(end, '出口背压抵消落差')
    return
  }
  const pump = src.pump?.device
  const feed = src.panel
    ? socketFeed(g, src.panel)
    : src.pump
      ? pumpFeed(g, src.pump.id, src.pump.device, dt)
      : undefined
  if (!feed) return
  const limit = src.limit - (src.panel ? Math.abs(src.panel.rate ?? 0) : (pump?.lastWaterLS ?? 0))
  const shaftLimit = src.pump && src.gauge > EPS ? (10 * src.pump.remainingKW) / src.gauge : Infinity
  let rate = Math.min(limit, shaftLimit, capacity(c, o, dt), available / drag, feed.available / dt)
  if (rate * dt <= EPS) return
  const rotorDrop = wheelCount ? (available - rate * resistance) / wheelCount : 0
  let breach: Path | undefined
  for (const p of route) {
    if (p === end && sink.prime) continue
    const gauge = p.staticBar - rate * p.resistance - rotorDrop * p.runners
    const pipe = p.n.pipe
    if (gauge > vessels[pipe.type].maxBar) {
      warn(end, '低点超过耐压 · 请更换耐压管', p.n.id)
      return
    }
    if (P_ATM_BAR + gauge <= vaporPressure(pipe.fluids, pipe.temp) + 1e-6) {
      // Use this absolute-pressure boundary for the next phase step.
      // Only that step may convert real liquid mass and latent heat.
      pipe.pressure = Math.max(-P_ATM_BAR, gauge)
      warn(end, '高点绝压过低 · 汽化断流，请降温或降低坡顶', p.n.id)
      return
    }
    if (p.n.vent !== undefined) {
      const air = readAir(g, p.n.vent)
      if (air.amountSL > EPS && air.volumeL > EPS && air.pressure > P_ATM_BAR + gauge + 1e-5) breach = p
    }
  }
  // An open vacuum breaker admits air only into space actually made by
  // draining the downstream leg. No free air, lost liquid or upstream debit.
  if (breach) {
    rate = Math.min(rate, 15)
    warn(end, '高点进气 · 先灌注排气，再关闭通气口', breach.n.id)
  }
  const moved = sink.accept(
    rate * dt,
    Math.max(1e-7, available - rate * end.resistance - rotorDrop * wheelCount),
  )
  if (!(moved > 0)) {
    warn(end, '接收端已满或背压过高 · 检查通气')
    return
  }
  rate = moved / dt
  // Entrained crystals ride only continuous, fully primed circuits.
  // Charge each line from its predecessor's pre-displacement stock.
  const space = g.world.space
  if (space.grains.size && !breach && !sink.prime && !wheelCount && sink.receiver !== undefined) {
    const transfers: Transfer[] = []
    let to = sink.receiver
    for (const { n } of route) {
      const volume = getLiquidTotal(n.pipe.fluids)
      if (volume)
        for (const a of new Set(
          space.grains
            .get(n.id)
            ?.filter((a) => a.line)
            .map((a) => a.group),
        ))
          transfers.push({
            from: n.id,
            to,
            group: a,
            fraction: moved / volume,
            fromLine: true,
            toLine: to !== sink.receiver,
          })
      to = n.id
    }
    const from = src.panel?.cell ?? ('cell' in feed ? feed.cell : undefined)
    if (typeof from === 'number') {
      const total = getLiquidTotal(feed.fluids)
      for (const layer of space.liquids.get(from)?.layers ?? []) {
        let amount = 0
        for (const [k, v] of Object.entries(feed.fluids)) if (groupOf(k) === layer.group) amount += v
        if (amount && total)
          transfers.push({
            from,
            to,
            group: layer.group,
            fraction: (moved * amount) / total / layer.liters,
            toLine: true,
          })
      }
    }
    carryGrains(g, transfers)
  }
  if (g.world.space.meters && !breach && sink.receiver !== undefined) {
    // Evidence of a continuous source-to-receiver displacement. Exclude
    // priming, pressure calculations, draining residual stock and gas breaks.
    g.world.space.meters.push({
      kind: src.draw ? 'boost' : 'passive',
      id: sink.receiver,
      from: src.panel?.cell,
      liters: moved,
      kw: src.draw,
      pipeVolume: route.reduce((sum, p) => sum + getLiquidTotal(p.n.pipe.fluids), 0),
    })
  }
  function drive(wheel: Wheel, inlet: number) {
    const run = c.wheels.get(wheel)!
    run.rate += rate
    run.inlet = inlet
    run.outlet = inlet - rotorDrop
    run.work += (rate * rotorDrop) / 10
    const id = src.pump?.id
    if (src.draw && id !== undefined && !run.pumpIds?.includes(id)) {
      ;(run.pumpIds ??= []).push(id)
      run.pumpKW += src.draw
    }
  }
  if (sink.wheel && !breach)
    drive(sink.wheel, end.staticBar - rate * end.resistance - end.runners * rotorDrop)
  if (sink.dir !== undefined) trackRate(end.n.pipe, sink.dir, rate)
  for (const p of route) {
    const { n, prev, edge } = p
    const { pipe } = n
    const gauge = p.staticBar - rate * p.resistance - rotorDrop * p.runners
    if (edge && prev) {
      edge.limit = Math.max(0, edge.limit - rate)
      if (edge.face) {
        const dir = edge.face.cell === prev.n.id ? 1 : -1
        measureSocket(edge.face, prev.n.pipe.fluids, rate * dir, '管内送液')
        edge.face.back = gauge
      }
      if (edge.wheel && !breach) drive(edge.wheel, gauge + rotorDrop)
      if (p !== breach) {
        trackRate(prev.n.pipe, edge.dir, rate)
        trackRate(pipe, opposite[edge.dir], -rate)
      }
    }
    if (p === end && sink.prime) n.room = Math.max(0, n.room - moved)
    else replace(pipe, moved, p === breach ? undefined : (prev?.n.pipe ?? feed))
    pipe.pressure = gauge
    n.used += rate
    pipe.lastFlowLS = n.used
    if (!breach) {
      pipe.flowWarning = undefined
      Object.assign(pipe.head!, {
        flowLS: n.used,
        highest: end.highest,
        availableBar: available,
        lossBar: resistance * rate,
        pumped: src.draw > 0,
        reason: sink.prime ? '管路灌注中' : undefined,
        limit: sink.prime ? end.n.id : undefined,
      })
    }
    if (p === breach) {
      const air = readAir(g, p.n.vent!)
      const amount = withdrawAir(g, air, (moved * air.amountSL) / air.volumeL)
      pipe.temp = mixedTemperature(
        pipe.temp,
        pipe.fluids,
        air.temp,
        air.fractions,
        amount,
        retainedHeat(pipe.frozen),
      )
      addAmounts((pipe.held ??= {}), air.fractions, amount)
      gasMeter(g.world.space, 'out', air.fractions, amount, air.temp)
      n.gas += amount
      n.room += moved
      pipe.head!.filled = false
      pipe.head!.purge = false
      return
    }
  }
  feed.debit(moved, dt)
  if (src.panel) trackRate(src.origin.pipe, opposite[src.panel.dir], -rate)
  if (pump && src.pump) {
    const work = (rate * src.gauge) / 10
    src.pump.remainingKW = Math.max(0, src.pump.remainingKW - work)
    if (pump.energy) pump.energy.workKW += work
    trackRate(src.origin.pipe, opposite[pump.dir], -rate)
  }
}

function propagate(g: GameState, c: Circuit, src: Supply, dt: number) {
  const queue: Path[] = [
    { n: src.origin, staticBar: src.gauge, resistance: src.resistance, highest: src.origin.id, runners: 0 },
  ]
  const orders: Delivery[] = []
  function request(p: Path, sink: Sink) {
    const o = order(p, sink)
    if (src.pump) orders.push(o)
    else deliver(g, c, src, o, dt)
  }
  const seen = new Set<Node>([src.origin])
  for (const p of queue) {
    const { n } = p
    const { pipe } = n
    const r = pipe.head!
    if (!src.draw && (n.pumps || r.pumped)) continue
    if (n.gas >= EPS) {
      if (p.staticBar > 0) r.purge = true
      warn(p, AIR_LOCK)
      continue
    }
    if (!r.flowLS && (!r.availableBar || p.staticBar > pipe.pressure)) {
      pipe.pressure = Math.max(-P_ATM_BAR, Math.min(vessels[pipe.type].maxBar, p.staticBar))
      r.availableBar = p.staticBar
      r.highest = p.highest
    }
    if (!r.filled) {
      if (src.draw && n === src.origin) {
        warn(p, '首段灌注中')
        continue
      }
      request(p, primer(n, src, p.prev?.n))
      continue
    }
    for (const sink of receivers(g, c, n, src, dt)) request(p, sink)
    if (n.gas >= EPS) continue
    const fluid = hydraulic(pipe.fluids)
    for (const edge of n.next) {
      const to = edge.to
      if (seen.has(to)) continue
      seen.add(to)
      const dz = heightOf(to.id) - heightOf(n.id)
      queue.push({
        n: to,
        prev: p,
        edge,
        staticBar: p.staticBar - dz * liquidHead(pipe.fluids),
        resistance: p.resistance + edge.resistance / mobility(fluid.viscosity),
        highest: heightOf(to.id) > heightOf(p.highest) ? to.id : p.highest,
        runners: p.runners + Number(!!edge.wheel),
      })
    }
  }
  if (src.pump) operatePump(g, c, src, queue, orders, dt)
}

// An interruption leaves the downstream stock untouched. Forward its
// location through the idle leg so inspecting either end finds the same
// fault. Stop at a working branch or a different local restriction.
function explainStops(c: Circuit) {
  const queue: Node[] = []
  for (const n of c.nodes.values()) {
    const head = n.pipe.head!
    if (head.flowLS) continue
    if (!head.reason) {
      const inlet = n.ports.find((p) => p.fitting !== 'inlet' && p.opening && p.message && !p.rate)
      const reason =
        n.gas >= EPS
          ? AIR_LOCK
          : !n.limit
            ? n.pipe.type === 'valve'
              ? '管道阀已关闭'
              : '凝固堵塞 · 先加热管段'
            : head.availableBar === undefined && inlet?.message !== '等待压差'
              ? inlet?.message
              : undefined
      if (reason) {
        head.reason = reason
        head.limit = n.id
        n.pipe.flowWarning = reason
      }
    }
    if (head.reason && head.limit === n.id) queue.push(n)
  }
  for (const n of queue) {
    const cause = n.pipe.head!
    for (const { to } of n.next) {
      const h = to.pipe.head!
      if (h.flowLS || h.reason || h.availableBar !== undefined) continue
      h.reason = to.pipe.flowWarning = cause.reason
      h.limit = cause.limit
      h.highest = cause.highest
      queue.push(to)
    }
  }
}

export function stepHydraulics(g: GameState, dt: number, pumpIds: Iterable<number> = []) {
  const s = g.world.space
  if (!(dt > 0) || !s.enabled || !s.panels.size || !surfaces(s).ports.length) return
  const c = network(g, pumpIds)
  const sources = [...c.nodes.values()].flatMap((n) => supplies(g, n))
  sources.sort((a, b) => b.draw - a.draw || a.origin.id - b.origin.id)
  for (const source of sources) propagate(g, c, source, dt)
  explainStops(c)
  for (const { ports, pipe, id } of c.nodes.values()) {
    for (const p of ports) {
      const delta = heightOf(p.cell) + socketHeight(p) - heightOf(id)
      p.back = pipe.pressure - delta * liquidHead(pipe.fluids)
    }
  }
  return c
}
