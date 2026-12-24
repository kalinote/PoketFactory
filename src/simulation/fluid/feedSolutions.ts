import type { Chamber } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { SOLUTIONS } from '@/data/fluids'
import { liquidAmount } from '../chemistry/inventory'
import { absorption, gasTransfers, transferGas } from './solutions'

// Gas-loaded solvent takes the same space as its free counterpart. Salt
// solutions need their own process and are never implicitly filtered out.
export function feedCarrier(key: string) {
  const s = SOLUTIONS[key]
  return s?.absorption ? s.solvent : key
}

export function feedLoads(src: Amounts) {
  if (!absorption.some((a) => src[a.key])) return src
  const loads: Amounts = {}
  for (const k in src) {
    const key = feedCarrier(k)
    loads[key] = (loads[key] ?? 0) + src[k]!
  }
  return loads
}

export function chargeLevel(b: Chamber, key: string) {
  const carrier = feedCarrier(key)
  let n = liquidAmount(b, carrier)
  if (b.liquidFeed) for (const a of absorption) if (a.solvent === carrier) n += b.liquidFeed[a.key] ?? 0
  return n
}

// Incoming liquid contacts the product hood. Only desorption goes through
// this one-way path. Bound solvent remains unavailable until gas can leave.
// Use the same finite partial pressure and kinetic model as a tank.
export function releaseFeedGas(
  stock: Amounts,
  outlet: Amounts,
  volume: number,
  room: number,
  temp: number,
  dt: number,
  capacity: number,
) {
  if (!(dt > 0 && room > 0) || !absorption.some((a) => stock[a.key])) return 0
  const moves = gasTransfers(stock, outlet, volume, temp, temp, dt, false, room)
  let heat = 0
  for (const { rule, n } of moves) if (n < 0) heat += n * rule.heat
  const factor =
    heat < 0
      ? Math.min(1, Math.max(0, ((temp + 40) * capacity) / -heat))
      : heat > 0
        ? Math.min(1, Math.max(0, ((3200 - temp) * capacity) / heat))
        : 1
  if (!factor) return 0
  for (const { rule, n } of moves) if (n < 0) transferGas(rule, stock, outlet, n * factor)
  return heat * factor
}
