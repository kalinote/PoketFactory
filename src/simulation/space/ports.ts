import { transferCharge } from './charge'
import { account } from './reactionMeter'
import { addMoles } from '../fluid/balance'
import { stepHydraulics } from '../hydraulics/solve'
import type { Circuit } from '../hydraulics/graph'
import { trackRate } from '../fluid/meter'
import { pipeSpan } from '../fluid/head'
import { METRIC } from '@/data/scale'
import { inclines } from '@/world/space/lines'
import { getPipeThermalFlowFactor } from '../chemistry/remelt'
import type { Container } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { Face, Panel } from '@/core/types/space'
import { isDirection } from '@/core/directions'
import { P_ATM_BAR } from '@/data/balance'
import { liquidSocket } from '@/data/components'
import { crossing } from './process'
import { gasMeter, portMeter } from './meter'
import { hasIntake, isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { pipeLiquidRate, hydraulic, liquidHead, liquidName, mobility, GRAVITY_BAR } from '../fluid/liquids'
import { sampleLiquid, sampleSlit, type Sample, takeLiquid, recordLiquid } from './matter'
import {
  adjacent,
  buildingAt,
  cellVolume,
  DOWN,
  heightOf,
  opposite,
  siteOf,
  UP,
} from '@/world/space/geometry'
import { surfaces } from '@/world/space/sections'
import { atLevel } from '@/world/space/levels'
import { submerged, clearance, slot } from '@/world/space/links'
import { mixtureCapacity } from '../thermal/physics'
import { airStock, emitGas, exhaustRoom, readAir, withdrawAir } from '../environment/air'
import { PortBatch } from './batch'
import {
  getFluidMapKind,
  getFluidTotal,
  getLiquidTotal,
  getPhaseSubMap,
  getPressureTier,
  getTankPortPressure,
  syncLegacyFluidFields,
} from '../fluid/properties'
import { pushFluidToTarget } from '../fluid/transfer'
import { facePressure, injectLiquid, surface, planInlet, injectColumn } from './liquid'

function pressed(b: Container, d: Face) {
  return isTankBuilding(b) ? (d === UP ? (b.gasPress ?? 0) : getTankPortPressure(b, d)) : b.pressure
}
function source(g: GameState, b: Container, id: number, d: Face) {
  if (isPortClosed(b, d) || (b.type === 'valve' && (!b.open || b.dir !== d))) return null
  const { x, y, z } = siteOf(id)
  const selected = isTankBuilding(b)
    ? isDirection(d)
      ? filterTankPortFluidMap(atLevel(g, z), x, y, b, b, d, b.fluids)
      : getPhaseSubMap(b.fluids, d !== UP && getLiquidTotal(b.fluids) > 0 ? 'liquid' : 'gas')
    : b.fluids
  const fluids = { ...selected }
  const total = getFluidTotal(fluids)
  const medium = getFluidMapKind(fluids)
  if (total < 1e-7 || !medium) return null
  return {
    fluids,
    total,
    medium,
    temp: b.temp,
    pressure: pressed(b, d),
    rate: b.type === 'valve' ? (b.flowRate ?? 1) : 1,
    debit(amount: number) {
      if (!amount) return
      for (const [k, v] of Object.entries(fluids)) {
        const left = (b.fluids[k] ?? 0) - v * (amount / total)
        if (left <= 0) delete b.fluids[k]
        else b.fluids[k] = left
      }
      syncLegacyFluidFields(b)
    },
  }
}
function quantity(gas: boolean, dp: number, dt: number, viscosity = 1) {
  if (!(dp > 1e-6)) return 0
  return (
    dt *
    (gas
      ? Math.min(2400, 850 * dp)
      : Math.min(liquidSocket.maxRate, liquidSocket.conductance * dp * mobility(viscosity)))
  )
}

function through(g: GameState, p: Panel, other: number, dt: number, batch: PortBatch) {
  const here = buildingAt(g.world, p.cell),
    there = buildingAt(g.world, other)
  const pump =
    here?.type === 'pump' && here.dir === p.dir
      ? here
      : there?.type === 'pump' && there.dir === opposite[p.dir]
        ? there
        : null
  if (pump) {
    p.medium = 'liquid'
    p.rate = (pump === here ? 1 : -1) * (pump.lastWaterLS ?? 0)
    if (p.rate) portMeter(p, pump.lastFractions, p.rate)
    p.message = p.rate ? '泵送中' : '检查液源及供电'
    return
  }
  if (!isContainer(here) || !isContainer(there)) {
    p.message = '两侧需要管道或容器'
    return
  }
  if (getPressureTier(here.type) !== getPressureTier(there.type)) {
    p.message = '管道压力等级不同'
    return
  }
  connect(g, p.cell, p.dir, other, here, there, dt, batch, p)
}

// Both sealed panel sockets and free ramps reserve against the same
// stock snapshot. Each directed face can be used by only one segment.
function connect(
  g: GameState,
  cell: number,
  d: Face,
  other: number,
  here: Container,
  there: Container,
  dt: number,
  batch: PortBatch,
  p?: Panel,
) {
  for (const forward of [true, false]) {
    const [a, b] = forward ? ([here, there] as const) : ([there, here] as const)
    const [id, to, dir] = forward ? ([cell, other, d] as const) : ([other, cell, opposite[d]] as const)
    if (isPortClosed(b, opposite[dir]) || (b.type === 'valve' && (!b.open || b.dir !== dir))) continue
    const stream = source(g, a, id, dir)
    if (!stream) continue
    const gas = stream.medium === 'gas'
    const lift = gas ? 0 : (heightOf(to) - heightOf(id)) * liquidHead(stream.fluids)
    const dp = stream.pressure - pressed(b, opposite[dir]) - lift
    // Legacy pipe gauges are quantized to 0.01 bar. A smaller residual
    // difference can only shuttle the same water between two idle pipes.
    if (!gas && dp <= 0.01) continue
    const { friction, section } = pipeSpan(g.world.space, dir, heightOf(to) - heightOf(id), a, b, p?.opening)
    const physical = !gas && g.world.space.scale === METRIC
    const conductance = (section * getPipeThermalFlowFactor(a)) / (physical ? 1 : friction)
    const n =
      (gas
        ? quantity(true, dp, dt)
        : dt *
          pipeLiquidRate(
            dp,
            hydraulic(stream.fluids).viscosity,
            stream.pressure,
            physical ? 1200 : 600,
            physical ? friction : 1,
          )) * conductance
    if (n <= 0) continue
    batch.request(
      a,
      stream.medium,
      Math.min(n, stream.total * 0.6),
      stream.total,
      stream.fluids,
      b,
      (amount) => {
        const moved = batch.admit(b, stream.fluids, amount, stream.temp)
        if (!moved) {
          if (p) p.message = '下游已满或相态不符'
          else if (!gas && getFluidMapKind(b.fluids) === 'gas') a.flowWarning = '管内有气，请在高处接排气口'
          return
        }
        stream.debit(moved)
        trackRate(a, dir, moved / dt, gas)
        trackRate(b, opposite[dir], -moved / dt, gas)
        // A sealed pipe sleeve still carries liquid. Include its measured
        // throughput in the next head-loss pass, just like an open slope.
        if (!p || physical) a.lastFlowLS = (a.lastFlowLS ?? 0) + moved / dt
        if (!p) {
          a.stateTag = gas ? '跨层送气' : '跨层送液'
          return
        }
        p.medium = stream.medium
        p.rate = ((forward ? 1 : -1) * moved) / dt
        portMeter(p, stream.fluids, p.rate / stream.total)
        p.back = pressed(b, opposite[dir])
        p.message = gas ? '管内送气' : '管内送液'
      },
    )
    return
  }
  if (p) p.message = '检查阀门、库存与扬程'
  else if (
    getLiquidTotal(here.fluids) > 0 &&
    !getFluidTotal(there.fluids) &&
    here.pressure <= liquidHead(here.fluids) + 0.01
  )
    here.flowWarning = '最高点缺压，请降低坡顶或提高入口压力'
}

function inlet(g: GameState, p: Panel, other: number, dt: number, batch: PortBatch) {
  const w = g.world
  const b = buildingAt(w, other)
  if (!isContainer(b)) {
    p.message = '面外未接供料管'
    return
  }
  const stream = source(g, b, other, opposite[p.dir])
  if (!stream) {
    p.message = '上游无料或阀门关闭'
    return
  }
  const { x, y, z } = siteOf(p.cell)
  const gas = stream.medium === 'gas'
  // A socket in the roof is at the base of the next layer. A feed from
  // below must lift the liquid one interval to reach a floor socket.
  const abs = P_ATM_BAR + stream.pressure - (!gas && p.dir === DOWN ? liquidHead(stream.fluids) : 0)
  const back = facePressure(g, p.cell, p.dir, p.height)
  const column = surface(g, p.cell)
  const atBase = gas ? abs : abs + column.head - back
  p.back = back - P_ATM_BAR
  p.medium = stream.medium
  if (gas && submerged(w, p.cell, p.dir, p.height)) {
    p.message = '气口浸没'
    return
  }
  const want = Math.min(
    stream.total,
    quantity(gas, abs - back, dt, gas ? 1 : hydraulic(stream.fluids).viscosity) *
      p.opening *
      clearance(w, p.cell, p.dir, p) *
      stream.rate,
  )
  if (!(want > 0)) {
    p.message = '压头不足'
    return
  }
  const plan = gas ? undefined : planInlet(g, column, atBase, liquidHead(stream.fluids))
  batch.request(
    b,
    stream.medium,
    want,
    stream.total,
    stream.fluids,
    null,
    (amount) => {
      const moved = gas
        ? emitGas(atLevel(g, z), x, y, stream.fluids, amount, stream.temp, false, 0, abs)
        : injectColumn(g, p.cell, stream.fluids, stream.temp, atBase, amount, plan)
      if (gas) {
        const parts = Object.fromEntries(Object.entries(stream.fluids).map(([k, n]) => [k, n / stream.total]))
        gasMeter(w.space, 'in', parts, moved, stream.temp)
      }
      stream.debit(moved)
      trackRate(b, opposite[p.dir], moved / dt, gas)
      p.rate = -moved / dt
      portMeter(p, stream.fluids, p.rate / stream.total)
      p.message = moved ? (gas ? '进气' : '补液') : '空间不足或背压过高'
    },
    true,
    undefined,
    plan
      ? { id: column.id, liters: plan.room }
      : {
          id: p.cell,
          liters: exhaustRoom(
            readAir(g, p.cell),
            stream.temp,
            mixtureCapacity(stream.fluids) / stream.total,
            abs,
          ),
        },
  )
}

function outlet(g: GameState, p: Panel, other: number, dt: number, batch: PortBatch) {
  const w = g.world,
    s = w.space
  const b = buildingAt(w, other)
  if (!b || b.type === 'bridge') {
    p.message = '面外请接管道、轮机或排气口'
    return
  }
  const { x, y, z } = siteOf(other)
  const wet = submerged(w, p.cell, p.dir, slot(p).lo)
  const air = readAir(g, p.cell)

  const back = isContainer(b)
    ? pressed(b, opposite[p.dir])
    : b.type === 'vent'
      ? Math.max(0, readAir(g, other).pressure - P_ATM_BAR)
      : 0
  p.back = back
  p.medium = wet ? 'liquid' : 'gas'
  const level = p.dir === DOWN ? 0 : p.dir === UP ? 1 : p.height
  const cap = cellVolume(w, p.cell)
  if (wet && p.span && p.dir < 4) {
    const { lo, hi } = slot(p)
    const parts = sampleSlit(s, p.cell, lo * cap, hi * cap)
    if (!parts.length) p.message = '接口处缺液'
    for (const { part, mid, share } of parts) request(part, mid / cap, share)
  } else request(wet ? sampleLiquid(s, p.cell, level * cap, p.dir === UP) : undefined, level, 1)

  function request(liquid: Sample | undefined, height: number, share: number) {
    if (!b || b.type === 'bridge') return
    if (wet && !liquid) {
      p.message = '出口被固体封堵'
      return
    }
    const head = liquid
      ? facePressure(g, p.cell, p.dir, height) + (p.dir === DOWN ? liquid.density * GRAVITY_BAR : 0)
      : air.pressure
    const gauge = head - P_ATM_BAR
    const available = liquid?.available ?? air.amountSL
    const want = Math.min(available, quantity(!wet, gauge - back, dt, liquid?.viscosity) * p.opening * share)
    if (!(want > 0)) {
      p.message = wet ? '液位或压头不足' : air.amountSL ? '背压过高或液面低于出口' : '无气体'
      return
    }
    const temp = wet && liquid ? liquid.temp : air.temp
    const map: Amounts = liquid?.fluids ?? airStock(air)
    // A vertical socket mates with plain pipe ends. Horizontal sockets can
    // also feed a directional machine through its normal admission function.
    batch.request(
      p.cell,
      wet ? 'liquid' : 'gas',
      want,
      available,
      map,
      isContainer(b) ? b : null,
      (amount) => {
        const moved = isDirection(p.dir)
          ? pushFluidToTarget(
              atLevel(g, z),
              x,
              y,
              p.dir,
              map,
              amount,
              temp,
              getPressureTier(b.type) ?? 'low',
              gauge,
              'space',
              batch.admit,
            )
          : isContainer(b) && b.type !== 'valve'
            ? batch.admit(b, map, amount, temp)
            : 0
        if (!moved) {
          p.message = wet ? '出口浸没 · 请接液管或降低液面' : '下游堵塞 · 检查方向与余量'
          return
        }
        if (liquid) {
          const n = takeLiquid(g, p.cell, liquid, moved)
          recordLiquid(s, 'out', map, n, liquid.liters, liquid.temp, p.cell)
        } else {
          gasMeter(s, 'out', air.fractions, withdrawAir(g, readAir(g, p.cell), moved), air.temp)
        }
        if (isContainer(b)) trackRate(b, opposite[p.dir], -moved / dt, !wet)
        p.rate = (p.rate ?? 0) + moved / dt
        portMeter(p, liquid?.fluids ?? air.fractions, moved / dt / (liquid?.liters ?? 1), undefined, 0, true)
        p.message = wet ? '出液' : '排气'
      },
      false,
      liquid?.group,
    )
  }
}

/** Process each shared fitting once in a stable order. Every receiver
 * admits a specific amount before a debit, including concurrent outlets. */
export function stepPorts(g: GameState, dt: number, circuit?: Circuit) {
  if (!(dt > 0)) return
  const s = g.world.space
  const ports = surfaces(s).ports
  if (!ports.length && !s.joints.size) return
  if (!circuit && ports.some((p) => p.fitting === 'tap')) circuit = stepHydraulics(g, dt)
  const batch = new PortBatch()
  for (const p of ports) {
    if (circuit?.panels.has(p)) continue
    p.rate = 0
    p.medium = undefined
    portMeter(p)
    p.back = undefined
    if (!p.opening) {
      p.message = '已关闭'
      continue
    }
    const other = adjacent(s, p.cell, p.dir)
    if (p.fitting === 'charge') {
      p.message = transferCharge(g, p)
      continue
    }
    if (p.fitting !== 'pipe' && !clearance(g.world, p.cell, p.dir, p)) {
      p.message = '固体封堵 · 加热或溶解'
      continue
    }
    if (p.fitting === 'pipe') through(g, p, other, dt, batch)
    if (p.fitting === 'inlet') inlet(g, p, other, dt, batch)
    if (p.fitting === 'outlet') outlet(g, p, other, dt, batch)
  }
  for (const { from, to, dir } of inclines(s)) {
    const a = buildingAt(g.world, from),
      b = buildingAt(g.world, to)
    if (
      isContainer(a) &&
      isContainer(b) &&
      !(a.head && b.head) &&
      getPressureTier(a.type) === getPressureTier(b.type)
    )
      connect(g, from, dir, to, a, b, dt, batch)
  }
  batch.commit()
  if (s.chemistry)
    for (const p of ports)
      if (p.cell === s.chemistry.cell && p.rates && p.fitting !== 'pipe')
        account(s, p.cell, addMoles({}, p.rates), -dt)
  if (s.process || s.projects?.length)
    for (const p of ports)
      if (p.rates && p.fitting !== 'pipe')
        for (const [k, n] of Object.entries(p.rates)) crossing(s, p, { [k]: 1 }, n * dt, p.medium === 'gas')
}

// Explicit release before dismantling. Never round a trace component away
// or use this control to separate an arbitrary liquid mixture.
export function drainAt(game: GameState, id: number) {
  const w = game.world,
    s = w.space
  const b = buildingAt(w, id)
  if (!s.enabled || (!isContainer(b) && !hasIntake(b))) return '未连接容器'
  const stock = isContainer(b) ? b.fluids : (b.inFluids ?? {})
  const temp = isContainer(b) ? b.temp : (b.inTemp ?? 25)
  const pressure = (d: Face) => (isContainer(b) ? pressed(b, d) : (b.inPress ?? 0))
  if (!getFluidTotal(stock)) return '管内有凝固物或滞留相，请先恢复流动'
  const liquid = getLiquidTotal(stock)
  const liquids = getPhaseSubMap(stock, 'liquid')
  const { x, y, z } = siteOf(id)
  const view = atLevel(game, z)
  let moved: number
  if (liquid) {
    const head = P_ATM_BAR + Math.max(0, pressure(DOWN)) + liquidHead(liquids)
    moved = injectLiquid(view, id, liquids, temp, head)
    for (const [key, n] of Object.entries(liquids)) {
      if (moved >= liquid) delete stock[key]
      else stock[key] = n * (1 - moved / liquid)
    }
  } else {
    const sum = getFluidTotal(stock)
    const head = Math.min(2.5, P_ATM_BAR + Math.max(0, pressure(UP)) + 0.01)
    moved = emitGas(view, x, y, stock, sum, temp, false, 0, head)
    if (moved > 0) {
      gasMeter(s, 'in', Object.fromEntries(Object.entries(stock).map(([k, n]) => [k, n / sum])), moved, temp)
      for (const k of Object.keys(stock)) {
        if (moved >= sum) delete stock[k]
        else stock[k] = stock[k]! * (1 - moved / sum)
      }
    }
  }
  if (!moved) return '本格容积不足或背压过高，请接管引流'
  if (isContainer(b)) syncLegacyFluidFields(b)
  else if (!getFluidTotal(stock)) {
    b.inFluids = undefined
    b.inPress = undefined
    b.inTemp = undefined
  }
  s.revision++
  game.emit({ type: 'save' })
  return (
    '已排出 ' +
    Number(moved.toPrecision(5)) +
    (liquid ? ' L ' + liquidName(liquids) : ' SL 气体') +
    (getFluidTotal(stock) > 0 ? ' · 仍有余量' : '')
  )
}
