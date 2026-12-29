import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { Panel } from '@/core/types/space'
import { P_ATM_BAR } from '@/data/balance'
import { liquidSocket } from '@/data/components'
import { adjacent, cellVolume, DOWN, heightOf, UP } from '@/world/space/geometry'
import { clearance, slot, submerged } from '@/world/space/links'
import { addAmounts, hydraulic, liquidHead, mobility } from '../fluid/liquids'
import { facePressure, injectColumn, surface } from '../space/liquid'
import { addLiquid, recordLiquid, sampleLiquid, sampleSlit, takeLiquid } from '../space/matter'
import { portMeter } from '../space/meter'
import { mixtureCapacity } from '../thermal/physics'

export function resetSocket(p: Panel) {
  p.rate = 0
  p.medium = 'liquid'
  p.back = undefined
  p.message = p.opening ? '等待压差' : '已关闭'
  portMeter(p)
}

// All graph nodes use gauge pressure at the *floor* of their cell. Convert
// the pressure at the actual hole to that datum exactly once, including
// floor/ceiling sockets. An exposed receiving hole still has to be reached.
export function socketHeight(p: Panel) {
  return p.dir === DOWN ? 0 : p.dir === UP ? 1 : p.height
}
export function socketGauge(g: GameState, p: Panel, map: Amounts, height = socketHeight(p)) {
  const dz = heightOf(p.cell) + height - heightOf(adjacent(g.world.space, p.cell, p.dir))
  return facePressure(g, p.cell, p.dir, height) - P_ATM_BAR + dz * liquidHead(map)
}

// A dry port can still receive. Only report exposure on the intake side.
export function socketBlock(g: GameState, p: Panel) {
  if (!p.opening) return '接口已关闭'
  if (!clearance(g.world, p.cell, p.dir, p)) return '孔口被固体封堵'
  return undefined
}
export function noFeedReason(g: GameState, p: Panel) {
  return socketBlock(g, p) ?? '孔口露出 · 降低取液高度'
}

export function socketFeed(g: GameState, p: Panel) {
  const w = g.world,
    s = w.space
  if (p.fitting === 'inlet' || socketBlock(g, p)) return
  const cap = cellVolume(w, p.cell)
  const h = socketHeight(p)
  const { lo, hi } = slot(p)
  const slit = p.dir < UP && !!p.span
  if (!submerged(w, p.cell, p.dir, slit ? lo : h)) return
  const sample = slit ? undefined : sampleLiquid(s, p.cell, h * cap, p.dir === UP)
  const parts = slit
    ? sampleSlit(s, p.cell, lo * cap, hi * cap)
    : sample
      ? [{ part: sample, share: 1, mid: h * cap }]
      : []
  if (!parts.length) return
  const wet = parts.reduce((a, b) => a + b.share, 0)
  // Integrate the immersed section. Its dry part supplies neither mass
  // nor conductance. Normalize once, then debit those exact strata.
  const fluids: Amounts = {}
  let available = Infinity,
    heat = 0,
    capacity = 0,
    gauge = 0
  for (const { part, share, mid } of parts) {
    const fraction = share / wet
    addAmounts(fluids, part.fluids, fraction / part.liters)
    const c = (mixtureCapacity(part.fluids) * fraction) / part.liters
    heat += c * part.temp
    capacity += c
    gauge += fraction * socketGauge(g, p, part.fluids, mid / cap)
    available = Math.min(available, part.available / fraction)
  }
  const section = p.opening * wet
  const viscosity = hydraulic(fluids).viscosity
  const temp = heat / capacity
  return {
    fluids,
    temp,
    available,
    gauge,
    section,
    resistance: portResistance(section, viscosity),
    debit(n: number, dt: number) {
      const top = surface(g, p.cell).source
      for (const { part, share } of parts) {
        const actual = takeLiquid(g, p.cell, part, (n * share) / wet)
        recordLiquid(s, 'out', part.fluids, actual, part.liters, part.temp, p.cell)
      }
      // A draw at the bottom of a full column releases space at the
      // free surface. Carry the lowest real layers down to replace it now.
      // Otherwise the next tap would sample a one-tick vacuum at the foot.
      let id = p.cell
      let vacated = n
      while (id !== top && vacated > 1e-9) {
        const above = adjacent(s, id, UP)
        if (above < 0) break
        let filled = 0
        while (vacated - filled > 1e-9) {
          const parcel = sampleLiquid(s, above)
          if (!parcel) break
          const actual = takeLiquid(g, above, parcel, vacated - filled)
          if (!(actual > 0)) break
          addLiquid(s, id, parcel.fluids, parcel.temp, actual / parcel.liters)
          filled += actual
        }
        vacated = filled
        id = above
      }
      measureSocket(p, fluids, n / dt, '自流取液')
    },
  }
}

export function portResistance(section: number, viscosity: number) {
  return 1 / (liquidSocket.conductance * section * mobility(viscosity))
}

export function receiveAtSocket(
  g: GameState,
  p: Panel,
  map: Amounts,
  temp: number,
  n: number,
  dp: number,
  dt: number,
) {
  // This is the head *remaining* above the receiver. Passing the inlet
  // gauge as an absolute bottom pressure would count the column twice.
  const absolute = surface(g, p.cell).head + dp
  const moved = injectColumn(g, p.cell, map, temp, absolute, n)
  if (moved > 0) measureSocket(p, map, -moved / dt, '注入')
  else p.message = '收满或背压过高 · 检查顶部通气'
  return moved
}

export function measureSocket(p: Panel, map: Amounts, rate: number, message: string) {
  const n = hydraulic(map).liters
  p.rate = (p.rate ?? 0) + rate
  if (n) portMeter(p, map, rate / n, undefined, 0, true)
  p.message = message
}
