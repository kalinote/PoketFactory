import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { Space, ReactionMeter } from '@/core/types/space'
import { spatialBalance } from '../fluid/balance'

export function measureReactions(g: GameState, cell: number) {
  const s = g.world.space,
    initial = spatialBalance(g, [cell]).moles
  const meter: ReactionMeter = {
    reference: {},
    cell,
    started: s.elapsed,
    initial,
    stock: { ...initial },
    feed: {},
    lost: {},
    net: {},
    heat: {},
  }
  s.chemistry = meter
  return meter
}
export function account(s: Space, id: number, amounts: Amounts, sign = 1, internal = false) {
  const m = s.chemistry
  if (!m || m.cell !== id) return
  for (const [k, v] of Object.entries(amounts)) {
    const n = v * sign
    m.stock[k] = (m.stock[k] ?? 0) + n
    if (!internal) {
      const side = n > 0 ? m.feed : m.lost
      side[k] = (side[k] ?? 0) + Math.abs(n)
    }
  }
}
// Explicit two-way transfers are booked separately. Pick up other stock
// changes (pumps, edits, surface injections) at the observation boundary.
export function syncMeter(g: GameState) {
  const s = g.world.space,
    m = s.chemistry
  if (!m) return
  const now = spatialBalance(g, [m.cell]).moles
  for (const k of new Set([...Object.keys(now), ...Object.keys(m.stock)])) {
    const n = (now[k] ?? 0) - (m.stock[k] ?? 0)
    if (Math.abs(n) > 1e-10) account(s, m.cell, { [k]: n })
  }
}
