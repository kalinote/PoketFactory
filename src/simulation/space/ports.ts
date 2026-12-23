import type { Container } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { Face, Panel } from '@/core/types/space'
import { isDirection } from '@/core/directions'
import { P_ATM_BAR } from '@/data/balance'
import { liquidRules } from '@/data/phase'
import { hasIntake, isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { takeWater } from '@/world/space/edit'
import {
  adjacent,
  buildingAt,
  cellVolume,
  DOWN,
  heightOf,
  opposite,
  siteOf,
  UP,
  waterAt,
} from '@/world/space/geometry'
import { surfaces } from '@/world/space/sections'
import { atLevel } from '@/world/space/levels'
import { submerged } from '@/world/space/links'
import { airStock, emitGas, readAir, withdrawAir } from '../environment/air'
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
import { facePressure, HEAD_BAR, injectWater, surface } from './water'

const vapor = liquidRules.get('water')!.gas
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
        const left = (b.fluids[k] ?? 0) - (v * amount) / total
        if (left <= 0) delete b.fluids[k]
        else b.fluids[k] = left
      }
      syncLegacyFluidFields(b)
    },
  }
}
function quantity(gas: boolean, dp: number, dt: number) {
  if (!(dp > 1e-6)) return 0
  return dt * (gas ? Math.min(2400, 850 * dp) : Math.min(80, 600 * dp))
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
    p.message = p.rate ? '泵送中' : '检查水源及供电'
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
  for (const forward of [true, false]) {
    const [a, b] = forward ? ([here, there] as const) : ([there, here] as const)
    const [id, to, dir] = forward
      ? ([p.cell, other, p.dir] as const)
      : ([other, p.cell, opposite[p.dir]] as const)
    if (isPortClosed(b, opposite[dir]) || (b.type === 'valve' && (!b.open || b.dir !== dir))) continue
    const stream = source(g, a, id, dir)
    if (!stream) continue
    const gas = stream.medium === 'gas'
    const lift = gas ? 0 : (heightOf(to) - heightOf(id)) * HEAD_BAR
    const dp = stream.pressure - pressed(b, opposite[dir]) - lift
    // Legacy pipe gauges are quantized to 0.01 bar. A smaller residual
    // difference can only shuttle the same water between two idle pipes.
    if (!gas && dp <= 0.01) continue
    const n = quantity(gas, dp, dt) * p.opening * stream.rate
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
          p.message = '下游已满或相态不符'
          return
        }
        stream.debit(moved)
        p.medium = stream.medium
        p.rate = ((forward ? 1 : -1) * moved) / dt
        p.back = pressed(b, opposite[dir])
        p.message = gas ? '管内送气' : '管内送液'
      },
    )
    return
  }
  p.message = '检查阀门、库存与扬程'
}

function inlet(g: GameState, p: Panel, other: number, dt: number, batch: PortBatch) {
  const w = g.world,
    ledger = w.space.ledger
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
  const abs = P_ATM_BAR + stream.pressure - (!gas && p.dir === DOWN ? HEAD_BAR : 0)
  const back = facePressure(g, p.cell, p.dir, p.height)
  const atBase = gas ? abs : abs + surface(g, p.cell).head - back
  p.back = back - P_ATM_BAR
  p.medium = stream.medium
  if (!gas && stream.fluids.water !== stream.total) {
    p.message = '自由液体仅支持水'
    return
  }
  if (gas && submerged(w, p.cell, p.dir, p.height)) {
    p.message = '气口浸没'
    return
  }
  const want = Math.min(stream.total, quantity(gas, abs - back, dt) * p.opening * stream.rate)
  if (!(want > 0)) {
    p.message = '压头不足'
    return
  }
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
        : injectWater(g, p.cell, amount, stream.temp, atBase)
      if (gas) {
        ledger.gasIn += moved
        ledger.steamIn += (moved * (stream.fluids[vapor] ?? 0)) / stream.total
      }
      stream.debit(moved)
      p.rate = -moved / dt
      p.message = moved ? (gas ? '进气' : '补水') : '空间不足或背压过高'
    },
    true,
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
  const wet = submerged(w, p.cell, p.dir, p.height)
  const air = readAir(g, p.cell)
  const liquid = s.water.get(p.cell)
  const back = isContainer(b)
    ? pressed(b, opposite[p.dir])
    : b.type === 'vent'
      ? Math.max(0, readAir(g, other).pressure - P_ATM_BAR)
      : 0
  p.back = back
  p.medium = wet ? 'liquid' : 'gas'
  const level = p.dir === DOWN ? 0 : p.dir === UP ? 1 : p.height
  const head = wet ? facePressure(g, p.cell, p.dir, p.height) + (p.dir === DOWN ? HEAD_BAR : 0) : air.pressure
  const gauge = head - P_ATM_BAR
  const available = wet
    ? waterAt(s, p.cell) - (p.dir === UP ? 0 : level * cellVolume(w, p.cell))
    : air.amountSL
  const want = Math.min(available, quantity(!wet, gauge - back, dt) * p.opening)
  if (!(want > 0)) {
    p.message = wet ? '水位或压头不足' : air.amountSL ? '背压过高或液面低于出口' : '无气体'
    return
  }
  const temp = wet && liquid ? liquid.temp : air.temp
  const map: Amounts = wet ? { water: want } : airStock(air)
  // A vertical socket mates with plain pipe ends. Horizontal sockets can
  // also feed a directional machine through its normal admission function.
  batch.request(p.cell, p.medium, want, available, map, isContainer(b) ? b : null, (amount) => {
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
      p.message = wet ? '出口浸没 · 请接液管或降低水位' : '下游堵塞 · 检查方向与余量'
      return
    }
    if (wet) s.ledger.pipeOut += takeWater(g, p.cell, moved)
    else {
      s.ledger.gasOut += withdrawAir(g, readAir(g, p.cell), moved)
      const steam = moved * (air.fractions[vapor] ?? 0)
      s.ledger.steamOut += steam
      p.steamRate = steam / dt
    }
    p.rate = moved / dt
    p.message = wet ? '出水' : (air.fractions[vapor] ?? 0) > 0.95 ? '排汽' : '混合气'
  })
}

/** Process each shared fitting once in a stable order. Every receiver
 * admits a specific amount before a debit, including concurrent outlets. */
export function stepPorts(g: GameState, dt: number) {
  if (!(dt > 0)) return
  const s = g.world.space
  const ports = surfaces(s).ports
  if (!ports.length) return
  const batch = new PortBatch()
  for (const p of ports) {
    p.rate = 0
    p.medium = undefined
    p.steamRate = 0
    p.back = undefined
    if (!p.opening) {
      p.message = '已关闭'
      continue
    }
    const other = adjacent(s, p.cell, p.dir)
    if (p.fitting === 'pipe') through(g, p, other, dt, batch)
    if (p.fitting === 'inlet') inlet(g, p, other, dt, batch)
    if (p.fitting === 'outlet') outlet(g, p, other, dt, batch)
  }
  batch.commit()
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
  const water = stock.water ?? 0
  const { x, y, z } = siteOf(id)
  const view = atLevel(game, z)
  let moved: number
  if (liquid) {
    if (water !== liquid) return '混合液或其他液体需经管路排出'
    const head = P_ATM_BAR + Math.max(0, pressure(DOWN)) + HEAD_BAR
    moved = injectWater(view, id, water, temp, head)
    if (moved >= water) delete stock.water
    else stock.water = water - moved
  } else {
    const sum = getFluidTotal(stock)
    const head = Math.min(2.5, P_ATM_BAR + Math.max(0, pressure(UP)) + 0.01)
    moved = emitGas(view, x, y, stock, sum, temp, false, 0, head)
    if (moved > 0) {
      s.ledger.gasIn += moved
      s.ledger.steamIn += (moved * (stock[vapor] ?? 0)) / sum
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
    (liquid ? ' L 水' : ' SL 气体') +
    (getFluidTotal(stock) > 0 ? ' · 仍有余量' : '')
  )
}
