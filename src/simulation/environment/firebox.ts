import type { GameState } from '@/core/types/game'
import type { Building } from '@/core/types/building'
import type { Fuel } from '@/data/species'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { P_ATM_BAR } from '@/data/balance'
import type { Amounts } from '@/core/types/material'
import { mixtureCapacity } from '../thermal/physics'
import { surfacePreference } from '../chemistry/routes'
import { burnFuel } from '../chemistry/combustion'
import { getFluidTotal } from '../fluid/properties'
import { addStock } from '../chemistry/inventory'
import { airEvent, emitGas, exhaustRoom, partialPressure, sampleAir, scaleMixture, withdrawAir } from './air'

interface Collector {
  shared?: boolean
  room: number
  accepts: (key: string) => boolean
}

// In forced-draft mode the gas inlets feed an isolated plenum. Inert gas
// leaves with the flue stream, never with the steam in the process chamber.
export function draftFirebox(
  game: GameState,
  x: number,
  y: number,
  box: Building<'furnace' | 'coal_gen'>,
  fuel: Fuel,
  airflow: number,
  dt: number,
  temp: number,
  collector?: Collector,
) {
  const air = sampleAir(game, x, y)
  const ox = fuel.oxidant
  const duct = box.type === 'furnace' && box.ducted
  const stock = duct ? (box.fireAir ?? {}) : {}
  const volume = getFluidTotal(stock)
  const want = burnFuel(fuel, airflow, box.burnTimer, dt)
  const full = (want.seconds * airflow) / fuel.burnTime
  let supply = 1,
    need = 0,
    feed = 0
  let gas = fuel.flueSL,
    heat = fuel.releaseKJ
  if (ox && full > 0) {
    const demand = ox.amount * full
    const share = volume > 0 ? (stock[ox.key] ?? 0) / volume : 0
    // At nominal draft the fire grate stays saturated down to 0.14 atm.
    // Below that point partial pressure and available inventory both matter.
    feed = duct ? Math.min(volume, demand / Math.max(0.14, share)) : 0
    const available = duct ? feed * share : air.amountSL * (air.fractions[ox.key] ?? 0)
    const draft = duct ? 1 : partialPressure(air, ox.key) / (0.14 * P_ATM_BAR)
    supply = Math.min(1, draft, available / demand)
    const lean = CHEMICAL_REACTIONS[ox.lean],
      rich = CHEMICAL_REACTIONS[ox.rich]
    const furnaceTemp = box.type === 'furnace' ? box.chamberTemp : box.temp
    if (
      supply < 1 &&
      lean?.gasInputs &&
      lean.gasOutputs &&
      rich?.heatPerBatch &&
      furnaceTemp >= (lean.minTempC ?? 0)
    ) {
      const fraction = surfacePreference(lean, { [ox.key]: demand * supply }, full, furnaceTemp)
      gas = scaleMixture(fuel.flueSL, 1 - fraction)
      addStock(gas, lean.gasOutputs, fraction)
      heat *= 1 - fraction + (fraction * (lean.heatPerBatch ?? 0)) / rich.heatPerBatch
      need = full * supply * (ox.amount * (1 - fraction) + (lean.gasInputs[ox.key] ?? 0) * fraction)
    } else need = demand * supply
  }
  const products = scaleMixture(gas, full * supply)
  if (ox && duct && volume) {
    const used = scaleMixture(stock, feed / volume)
    if (used[ox.key]) used[ox.key] = Math.max(0, (used[ox.key] ?? 0) - need)
    addStock(products, used, 1)
  }
  // Reserve space before committing fuel, oxygen or the forced-draft feed.
  // Each collected species uses real manifold capacity. Only the remainder
  // needs outdoor space, at the highest possible exhaust temperature.
  function plan(factor: number) {
    const gases = scaleMixture(products, factor)
    const exhaust: Amounts = {},
      trapped: Amounts = {}
    let room = Math.max(0, collector?.room ?? 0)
    // A connected common chamber has no second, selective exhaust.
    // Reduce combustion before consuming fuel if the whole plume cannot fit.
    if (collector?.shared) return { gases, exhaust, trapped: gases, fits: getFluidTotal(gases) <= room }
    for (const [key, n] of Object.entries(gases)) {
      const captured = room && collector?.accepts(key) ? Math.min(room, n) : 0
      if (captured) {
        trapped[key] = captured
        room -= captured
      }
      if (n > captured) exhaust[key] = n - captured
    }
    const out = getFluidTotal(exhaust)
    const removed = !duct ? need * factor : 0
    const fresh =
      removed && ox
        ? {
            ...air,
            amountSL: Math.max(0, air.amountSL - removed),
            capacity: Math.max(0, air.capacity - mixtureCapacity({ [ox.key]: removed })),
            pressure: air.pressure * (1 - removed / air.amountSL),
          }
        : air
    const fits = !out || out <= exhaustRoom(fresh, temp, mixtureCapacity(exhaust) / out)
    return { gases, exhaust, trapped, fits }
  }
  let limit = 1,
    result = plan(1)
  if (!result.fits) {
    let hi = 1
    limit = 0
    for (let i = 0; i < 24; i++) {
      const mid = (limit + hi) / 2
      if (plan(mid).fits) limit = mid
      else hi = mid
    }
    result = plan(limit)
  }
  const oxygen = limit * need
  if (ox) {
    if (duct && volume) box.fireAir = scaleMixture(stock, 1 - (feed * limit) / volume)
    else if (oxygen) withdrawAir(game, air, oxygen, ox.key, '燃烧耗氧')
    if (!supply) airEvent(game, air.id, '缺氧', 0)
  }
  if (limit < 1) airEvent(game, air.id, '排气受阻', 0)
  const seconds = want.seconds * supply * limit
  return {
    seconds,
    remaining: Math.max(0, box.burnTimer - seconds),
    ...result,
    energy: heat * full * supply * limit,
    supply: supply * limit,
    oxygen,
    ducted: !!duct,
    blocked: limit < 1,
  }
}

export function purgeDuct(game: GameState, x: number, y: number, box: Building<'furnace'>) {
  const feed = box.fireAir
  if (!feed || box.ducted) return
  const total = getFluidTotal(feed)
  const sent = emitGas(game, x, y, feed, total, box.fireTemp ?? 25)
  box.fireAir = sent < total ? scaleMixture(feed, 1 - sent / total) : undefined
}
