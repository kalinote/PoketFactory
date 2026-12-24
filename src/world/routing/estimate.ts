import { isContainer } from '@/buildings/guards'
import { isPipeType } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import { DIRECTIONS } from '@/core/directions'
import type { GameState } from '@/core/types/game'
import { DX, DY, P_ATM_BAR, PUMP_RATE_LS, STEAM_TRAP_RATE_LS } from '@/data/balance'
import { vessels } from '@/data/vessels'
import { dischargePoint } from '@/simulation/environment/media'
import { pumpHead, pressureAlong } from '@/simulation/fluid/head'
import { hydraulic, mobility } from '@/simulation/fluid/liquids'
import { externalIntake, pumpSample } from '@/simulation/space/matter'
import { adjacent, buildingAt, heightOf, opposite, panelAt, planarPortFree, siteOf } from '../space/geometry'
import { atLevel } from '../space/levels'
import { jointDirection, linkLength } from '../space/lines'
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
  if (!pump.powered || !pump.powerRatio) return { warning: '供电不足' }
  if (pump.control && !pump.control.running) return { warning: '泵已停机' }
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
  const flow = Math.min(
    PUMP_RATE_LS * pump.powerRatio * Math.min(1, mobility(hydraulic(map).viscosity)),
    outlet ? STEAM_TRAP_RATE_LS : Infinity,
  )
  let pressure = pumpHead(pump.powerRatio),
    min = pressure
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!,
      b = path[i]!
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
      return { warning: '接口已关闭' }
    const dz = heightOf(b) - heightOf(a)
    const resistance =
      Math.max(vessels[left.type].flowResistance, vessels[right.type].flowResistance) / opening
    pressure = pressureAlong(map, pressure, dz, flow, linkLength(d, dz), resistance)
    if (pressure > vessels[right.type].maxBar) return { warning: '低点超过耐压' }
    min = Math.min(min, pressure)
  }
  return {
    flow,
    remaining: pressure - back,
    warning: min <= 0 ? '最高点缺压' : pressure <= back ? '出口背压过高' : undefined,
  }
}
