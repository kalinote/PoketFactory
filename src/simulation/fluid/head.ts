import { PIPE_MAX_LOSS_BAR } from '@/data/balance'
import type { Amounts } from '@/core/types/material'
import { hydraulic, mobility, GRAVITY_BAR } from './liquids'

export function pumpHead(fraction: number) {
  return fraction > 0 ? +(0.8 + 2 * Math.min(1, fraction)).toFixed(2) : 0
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
