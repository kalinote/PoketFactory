import type { GameState } from '@/core/types/game'
import type { Panel } from '@/core/types/space'
import { P_ATM_BAR } from '@/data/balance'
import { liquidRules } from '@/data/phase'
import { SUBSTANCES } from '@/data/substances'
import { takeWater } from '@/world/space/edit'
import { adjacent, gasVolume, panelAt, UP, waterAt } from '@/world/space/geometry'
import { roomOpening } from '@/world/space/links'
import { airStock, partialPressure, readAir, setAirStock, type AirSample } from '../environment/air'
import { getFluidPhasePoints } from '../fluid/properties'
import { limitToEquilibrium, saturationBar } from '../thermal/phase'
import { contactHeat, mixtureCapacity } from '../thermal/physics'

// The first free liquid. Capacity, pressure curve, volume change and
// latent heat all come from the same substance table as tanks and pipes.
export const waterRule = liquidRules.get('water')!
const { id: substance, liquid, gas, slPerL, vaporization } = waterRule
const reference = SUBSTANCES[substance].boilK - 273.15
export const waterCp = mixtureCapacity({ [liquid]: 1 })
const vaporCp = mixtureCapacity({ [gas]: slPerL })
export function boilAt(absolute: number) {
  return getFluidPhasePoints(substance, absolute - P_ATM_BAR).boilC
}

// Common enthalpy datum. One litre of water and the corresponding SL of
// vapour differ by exactly the table latent heat at normal boiling point.
export function enthalpy(liquidL: number, temp: number, air: AirSample) {
  return (
    liquidL * waterCp * (temp - reference) +
    air.capacity * (air.temp - reference) +
    (((air.fractions[gas] ?? 0) * air.amountSL) / slPerL) * vaporization
  )
}
function account(g: GameState, id: number, deltaL: number, dt: number) {
  const { ledger, phaseRates } = g.world.space
  if (deltaL > 0) ledger.vaporized += deltaL
  else ledger.condensed -= deltaL
  ledger.latent += deltaL * vaporization
  phaseRates.set(id, (phaseRates.get(id) ?? 0) + deltaL / dt)
}

function evaporate(g: GameState, id: number, air: AirSample, dt: number) {
  const w = g.world,
    water = w.space.water.get(id)
  if (!water || water.temp <= 25 || !air.volumeL) return
  const { temp, liters } = water
  const boiling = boilAt(air.pressure)
  const excess = temp - boiling
  const vapor = air.amountSL * (air.fractions[gas] ?? 0)
  const deficit = saturationBar(waterRule, temp) - partialPressure(air, gas)
  if (deficit <= 1e-6) return
  // Only bulk boiling can use the fast path. The exposed interface can
  // also evaporate slowly into an unsaturated mixture below boiling.
  const flux = excess > 0 ? Math.min(8, 0.25 * deficit + excess * 2) : Math.min(0.25, 0.12 * deficit)
  const initial = liters * waterCp
  const after = (n: number) =>
    reference + (initial * (temp - reference) - n * vaporization) / (initial + n * (vaporCp - waterCp))
  const gasT = (n: number, t: number) =>
    (air.capacity * air.temp + n * vaporCp * t) / (air.capacity + n * vaporCp)
  const amount = limitToEquilibrium(Math.min(liters, flux * dt), (n) => {
    const t = after(n)
    if (t < 25) return false
    const volume = air.volumeL + (id === air.id ? n : 0)
    const bar = (P_ATM_BAR * (gasT(n, t) + 273.15)) / 298.15 / volume
    return excess > 0
      ? t >= boilAt((air.amountSL + n * slPerL) * bar)
      : saturationBar(waterRule, t) >= (vapor + n * slPerL) * bar
  })
  if (!(amount > 0)) return
  const t = after(amount)
  takeWater(g, id, amount)
  water.temp = t
  const stock = airStock(air)
  stock[gas] = vapor + amount * slPerL
  setAirStock(g, air.id, stock, gasT(amount, t))
  account(g, id, amount, dt)
}

// A cold wall receives both latent and sensible heat. Condensate is a
// free droplet in this cell and falls in the next gravity pass. Never put
// it through the wall or in the inventory of an unrelated machine.
export function condense(
  g: GameState,
  air: AirSample,
  wall: Panel | undefined,
  cap: number,
  t: number,
  k: number,
  dt: number,
) {
  const vapor = air.amountSL * (air.fractions[gas] ?? 0)
  if (vapor <= 0 || !air.volumeL || !cap || !k) return 0
  const partial = partialPressure(air, gas)
  const excess = partial - saturationBar(waterRule, t)
  if (excess <= 1e-6) return 0
  const heat = vaporization + vaporCp * (air.temp - reference) - waterCp * (t - reference)
  if (heat <= 0) return 0
  const max = Math.min(vapor / slPerL, air.volumeL * 0.99, excess * k * dt)
  const amount = limitToEquilibrium(max, (n) => {
    const pressure = (partial * (1 - (n * slPerL) / vapor)) / (1 - n / air.volumeL)
    return pressure >= saturationBar(waterRule, t + (n * heat) / (wall ? cap : cap + waterCp * n))
  })
  if (!(amount > 0)) return 0
  const stock = airStock(air)
  stock[gas] = Math.max(0, vapor - amount * slPerL)
  setAirStock(g, air.id, stock, air.temp)
  const s = g.world.space
  const before = s.water.get(air.id)
  const old = before?.liters ?? 0
  const temp =
    (old * (before?.temp ?? 0) + t * amount + (wall ? 0 : (heat * amount) / waterCp)) / (old + amount)
  s.water.set(air.id, { liters: old + amount, temp })
  if (wall) wall.temp += (heat * amount) / cap
  account(g, air.id, -amount, dt)
  return amount
}

/** Liquid against the actual gas pocket above it. A flooded stack has
 * only one free surface. Empty headspace may initially be a vacuum. */
export function phaseContact(g: GameState, id: number, dt: number) {
  const w = g.world,
    s = w.space,
    water = s.water.get(id)
  if (!water || water.liters <= 0) return
  let top = id
  if (gasVolume(w, id) < 1e-7) {
    top = adjacent(s, id, UP)
    if (
      top < 0 ||
      panelAt(s, id, UP) ||
      gasVolume(w, top) <= 0 ||
      waterAt(s, top) > 0 ||
      !roomOpening(w, id, top, UP)
    )
      return
  }
  let air = readAir(g, top)
  const cap = waterCp * water.liters
  const q = contactHeat(water.temp - air.temp, cap, air.capacity, 85, dt)
  if (Math.abs(q) > 1e-9) {
    water.temp -= q / cap
    setAirStock(g, top, airStock(air), air.temp + q / air.capacity)
    air = readAir(g, top)
  }
  if (top === id && condense(g, air, undefined, cap, water.temp, 0.28, dt) > 0) return
  evaporate(g, id, air, dt)
}
