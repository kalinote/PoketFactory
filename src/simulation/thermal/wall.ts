import type { Amounts } from '@/core/types/material'
import { exchangerWall, type Wall } from '@/data/vessels'
import { contactHeat, fluidHeatCapacity, mixedTemperature } from './physics'

export function channelCapacity(map: Amounts) {
  return fluidHeatCapacity(map, exchangerWall.contact)
}
export function channelTemperature(
  temp: number,
  current: Amounts,
  inlet: number,
  source: Amounts,
  fraction: number,
) {
  return mixedTemperature(temp, current, inlet, source, fraction, exchangerWall.capacity, channelCapacity)
}

// The wall never gets access to an inventory. The same thermal interface
// accepts a moving stream, a closed vessel or the contents of a mould.
interface Side {
  temp: number
  capacity: number
}
export function throughWall(a: Side, b: Side, wall: Wall | undefined, dt: number, area = 1) {
  const q = contactHeat(a.temp - b.temp, a.capacity, b.capacity, (wall?.conductance ?? 0) * area, dt)
  return {
    heat: q,
    first: q ? a.temp - q / a.capacity : a.temp,
    second: q ? b.temp + q / b.capacity : b.temp,
  }
}
