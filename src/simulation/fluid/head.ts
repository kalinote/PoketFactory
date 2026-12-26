import type { Container } from '@/core/types/building'
import type { Face, Space } from '@/core/types/space'
import { METRIC, resistanceLength } from '@/data/scale'
import { vessels } from '@/data/vessels'
import { PIPE_MAX_LOSS_BAR } from '@/data/balance'
import type { Amounts } from '@/core/types/material'
import { hydraulic, mobility, GRAVITY_BAR } from './liquids'

export function pumpHead(fraction: number) {
  return fraction > 0 ? +(0.8 + 2 * Math.min(1, fraction)).toFixed(2) : 0
}

// One effective length for preview, propagation and the flow solver.
// Valves reduce the available section once, including at the rated cap.
export function pipeSpan(
  s: Space,
  dir: Face,
  dz: number,
  a: Container,
  b: Container,
  opening = 1,
  bridges = 0,
) {
  const valve = Math.min(
    a.type === 'valve' ? (a.flowRate ?? 1) : 1,
    b.type === 'valve' ? (b.flowRate ?? 1) : 1,
  )
  const length = resistanceLength(s, dir, dz, bridges)
  const friction = length * Math.max(vessels[a.type].flowResistance, vessels[b.type].flowResistance)
  const section = opening * valve
  return { friction, section, lossLength: friction / (s.scale === METRIC ? section : opening) }
}

// Gauge pressures, bar. A static column pays only the signed elevation
// term. A flowing one additionally loses head with length and viscosity.
export function lineLoss(flow: number, viscosity: number, length = 1, resistance = 1) {
  if (flow <= 0.05) return 0
  return (Math.min(PIPE_MAX_LOSS_BAR, 0.0028 * flow) * length * resistance) / mobility(viscosity)
}
export function pressureAlong(
  fluids: Amounts,
  gauge: number,
  delta: number,
  flow: number,
  length: number,
  resistance = 1,
) {
  const { density, viscosity } = hydraulic(fluids)
  return gauge - GRAVITY_BAR * density * delta - lineLoss(flow, viscosity, length, resistance)
}
