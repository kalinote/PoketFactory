import type { Amounts } from '@/core/types/material'
import type { Panel, Space } from '@/core/types/space'
import { fluidEnthalpy } from '../fluid/balance'
import { addAmounts } from '../fluid/liquids'

// Historical instruments from Z-7 display a dedicated steam counter.
// This adapter mirrors that one channel after metering every component.
export function gasMeter(s: Space, dir: 'in' | 'out', fractions: Amounts, amount: number, temp: number) {
  s.ledger[dir === 'in' ? 'carriedIn' : 'carriedOut'] += fluidEnthalpy(fractions, temp) * amount
  addAmounts(s.materials[dir], fractions, amount)
  const legacy = amount * (fractions.steam ?? 0)
  if (dir === 'in') {
    s.ledger.gasIn += amount
    s.ledger.steamIn += legacy
  } else {
    s.ledger.gasOut += amount
    s.ledger.steamOut += legacy
  }
}
export function portMeter(
  p: Panel,
  stock?: Amounts,
  rate = 0,
  other?: Amounts,
  back = 0,
  accumulate = false,
) {
  if (!stock) {
    p.rates = undefined
    p.steamRate = 0
    return
  }
  const rates: Amounts = accumulate && p.rates ? p.rates : {}
  for (const key in stock) rates[key] = (rates[key] ?? 0) + stock[key]! * rate
  if (other) for (const key in other) rates[key] = (rates[key] ?? 0) + other[key]! * back
  p.rates = rates
  p.steamRate = rates.steam ?? 0
}
