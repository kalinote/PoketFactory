import type { Container } from '@/core/types/building'
import type { Face } from '@/core/types/space'

// A face has its own two signed channels. Use accepted volume only. Positive
// is an outflow from the inspected vessel, independent of the camera layer.
export function trackRate(b: Container, dir: Face, rate: number, gas = false) {
  if (!rate) return
  const values = gas ? (b.gasFaceRates ??= []) : (b.faceRates ??= [])
  values[dir] = (values[dir] ?? 0) + rate
}

export function trackTransfer(b: Container, dir: Face, amount: number, gas: boolean) {
  if (b.meterDt) trackRate(b, dir, amount / b.meterDt, gas)
}
