import { isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { getTankStats } from '@/buildings/tanks'
import type { Actuator, Building, Signal, SignalControl } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { COLS, ROWS } from '@/data/balance'
import { getBuildingAt } from '@/world/grid'
import { getFluidCap, getLiquidTotal } from './properties'

export const SIGNAL_LIST = ['temperature', 'pressure', 'level'] as const
export const signals = {
  temperature: { name: '温度', unit: '°C', min: -273, max: 3800, low: 20, high: 25 },
  pressure: { name: '压力', unit: 'bar', min: 0, max: 100, low: 3, high: 6 },
  level: { name: '液位', unit: '%', min: 0, max: 100, low: 20, high: 80 },
}

export function isActuator(b: Building): b is Actuator {
  return (
    b.type === 'compressor' ||
    b.type === 'regulator' ||
    b.type === 'valve' ||
    b.type === 'steam_trap' ||
    b.type === 'pump'
  )
}

export function readSignal(game: GameState, x: number, y: number, signal: Signal) {
  const b = getBuildingAt(game, x, y)
  if (!b) return null
  if (isChamber(b))
    return signal === 'temperature' ? b.chamberTemp : signal === 'pressure' ? b.chamberPress : null
  if (signal === 'temperature') {
    if (b.type === 'heat_exchanger' && b.isolated) return null
    return 'temp' in b && typeof b.temp === 'number' ? b.temp : null
  }
  if (!isContainer(b)) return null
  if (signal === 'pressure') return b.pressure
  const cap = isTankBuilding(b) ? getTankStats(game, x, y).capL : getFluidCap(b.type)
  return Math.min(100, (100 * (getLiquidTotal(b.fluids) + getLiquidTotal(b.held ?? {}))) / cap)
}

export function validControl(c: SignalControl) {
  const { min, max } = signals[c.signal]
  return (
    c.low >= min && c.low < c.high && c.high <= max && [c.low, c.high].every((v) => Number.isInteger(v * 10))
  )
}

export function sampleControl(game: GameState, b: Actuator) {
  const c = b.control
  if (!c) return false
  const previous = c.running
  const value = readSignal(game, c.x, c.y, c.signal)
  b.signalValue = value
  // Inside the deadband the previous switch position survives, even across saves.
  if (value === null || !Number.isFinite(value)) c.running = false
  else if (value >= c.high) c.running = c.above
  else if (value <= c.low) c.running = !c.above
  if (b.type === 'valve') b.open = c.running
  return previous !== c.running && (b.type === 'pump' || b.type === 'compressor')
}

// Sample after the pressure pass, before any actuator moves the next charge.
export function sampleControls(game: GameState) {
  let demandChanged = false
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      const b = game.world.grid[y]?.[x]
      if (b && 'control' in b && b.control && sampleControl(game, b)) demandChanged = true
    }
  return demandChanged
}
