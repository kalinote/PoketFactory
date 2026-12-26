import type { Face, LiquidCurrent, Space } from '@/core/types/space'
import { FACES, opposite } from '@/world/space/geometry'

// Signed accepted L/s on each physical face, positive into the cell.
// Keep the dominant direction for single-face instruments and old snapshots.
export function measure(
  current: LiquidCurrent | undefined,
  side: Face,
  rate: number,
  lip?: number,
  speed?: number,
) {
  current ??= { dir: side, rate: 0 }
  const faces = (current.faces ??= [0, 0, 0, 0, 0, 0])
  const q = (faces[side] = faces[side]! + rate)
  if (speed !== undefined) {
    const speeds = (current.speeds ??= [])
    speeds[side] = (speeds[side] ?? 0) + speed
  }
  if (Math.abs(q) > current.rate) {
    current.rate = Math.abs(q)
    current.dir = q > 0 ? opposite[side] : side
  }
  if (side < 4 && q > 0) {
    current.inlets = (current.inlets ?? 0) | (1 << side)
    if (lip !== undefined) (current.lips ??= [])[side] = lip
  }
  return current
}

// A long update can contain multiple equal solver steps. Average rates
// over the whole interval, including dry steps, instead of summing L/s.
export function accumulate(s: Space, totals: Space['currents'], steps: number) {
  for (const [id, current] of s.currents) {
    let sum = totals.get(id)
    for (const side of FACES) {
      const q = current.faces?.[side]
      const speed = current.speeds?.[side]
      if (q)
        sum = measure(
          sum,
          side,
          q / steps,
          current.lips?.[side],
          speed === undefined ? undefined : speed / steps,
        )
    }
    if (sum) totals.set(id, sum)
  }
  s.currents.clear()
}

export function finish(s: Space, totals: Space['currents']) {
  s.flows.clear()
  for (const [id, sum] of totals) {
    let current: LiquidCurrent | undefined
    let net = 0
    for (const side of FACES) {
      const q = sum.faces?.[side]
      if (q) {
        current = measure(current, side, q, sum.lips?.[side], sum.speeds?.[side])
        net += q
      }
    }
    if (current) s.currents.set(id, current)
    s.flows.set(id, net)
  }
}
