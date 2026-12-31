import { produced } from './trialEvents'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { LiquidLayer, Panel } from '@/core/types/space'
import { P_ATM_BAR } from '@/data/balance'
import { FLUIDS, SOLUTIONS } from '@/data/fluids'
import { liquidRules, vaporRules, type PhaseRule } from '@/data/phase'
import { adjacent, gasVolume, panelAt, UP, liquidAt } from '@/world/space/geometry'
import { roomOpening } from '@/world/space/links'
import { airStock, partialPressure, readAir, commitAirStock, type AirSample } from '../environment/air'
import { getFluidPhasePoints } from '../fluid/properties'
import { liquidActivity, molesPerUnit } from '../fluid/balance'
import { areaFactor } from '@/data/scale'
import { phaseBoundary, latentAt, surfaceRate, limitToEquilibrium, saturationBar } from '../thermal/phase'
import { contactHeat, gasPressure } from '../thermal/physics'
import { addSolid } from './fusion'
import { dissolveGas } from './solutions'
import { salts } from '../fluid/solids'
import { assign, type GasMove, availableSolvent, splitSolvent } from '../fluid/solutions'
import { addAmounts, groupOf } from '../fluid/liquids'
import { mixtureCapacity } from '../thermal/physics'
import { addLiquid, pinAir, replaceLayer } from './matter'

export function boilAt(rule: PhaseRule, absolute: number) {
  return getFluidPhasePoints(rule.id, absolute - P_ATM_BAR).boilC
}
function account(g: GameState, id: number, r: PhaseRule, delta: number, dt: number) {
  const { ledger, phaseRates, materials } = g.world.space
  if (g.world.space.projects?.length && delta < 0)
    produced(g.world.space, id, r.id, -delta * molesPerUnit(r.liquid))
  const k = delta > 0 ? 'vaporized' : 'condensed'
  ledger[k] += Math.abs(delta)
  materials[k][r.liquid] = (materials[k][r.liquid] ?? 0) + Math.abs(delta)
  ledger.latent += delta * r.vaporization
  phaseRates.set(id, (phaseRates.get(id) ?? 0) + delta / dt)
}

const noActivities: Amounts = {}
const noExpansion = { heat: 0, c: 0, sl: 0, expansion: 0 }
interface Flux {
  rule: PhaseRule
  fraction: number
  pressure: number
  deficit: number
  amount: number
}

// For one solvent with no salt, numerator and denominator accumulate
// the exact same terms in the same order. Other mixtures retain the
// general activity calculation and canonical key order.
function soleSolvent(fluids: Amounts) {
  let solvent: string | undefined
  let total = 0
  for (const key in fluids) {
    if (salts.has(key)) return
    const carrier = SOLUTIONS[key]?.solvent ?? key
    if (solvent && solvent !== carrier) return
    solvent = carrier
    total += fluids[key]! * molesPerUnit(carrier)
  }
  return total > 0 && Number.isFinite(total) ? solvent : undefined
}

// Absorption and sensible heat may already have installed a private
// inventory. No other cell or pressure sample can see this intermediate
// before the contact returns. Never take ownership of a pre-existing map.
function inventory(air: AirSample, owned: boolean) {
  if (!owned || !air.amountSL) return airStock(air)
  const stock = air.fractions
  for (const key in stock) {
    const n = stock[key]!
    if (n > 0) stock[key] = n * air.amountSL
    else delete stock[key]
  }
  return stock
}

// One short-lived workspace per heat pass, shared by consecutive
// interfaces. Neither the liquid nor the sampled gas escapes this pass.
// The search callback is allocated once even when thousands of parcels
// need a test. Bound solvent and competing vapours use the same search.
export class SurfaceBatch {
  sample?: AirSample
  moves: GasMove[] = []
  fluxes: Flux[] = []
  l!: LiquidLayer
  air!: AirSample
  id = 0
  boiling = false
  coupled = false
  bound = false
  heat = 0
  volume = 0
  sl = 0
  vaporCapacity = 0
  deltaCapacity = 0
  count = 0

  offer(g: GameState, key: string, fraction: number) {
    const { id, air, l } = this
    const r = liquidRules.get(key)
    if (!r) return 0
    const limit = phaseBoundary(r, air.pressure, l.temp)
    if (limit) {
      g.world.space.phaseLimit.set(id, r.name + ' · ' + limit)
      return 0
    }
    const pressure = saturationBar(r, l.temp) * fraction
    const deficit = pressure - partialPressure(air, r.gas)
    const f = this.fluxes[this.count++]
    if (!f) this.fluxes.push({ rule: r, fraction, pressure, deficit, amount: 0 })
    else {
      f.rule = r
      f.fraction = fraction
      f.pressure = pressure
      f.deficit = deficit
      f.amount = 0
    }
    return pressure
  }

  // Only an exhausted free component can bring dissolved material to the
  // interface. Its carrier gas and heat participate in trial pressure too.
  split(x: number) {
    const { l, fluxes } = this
    const fluids = { ...l.fluids },
      gases: Amounts = {},
      deposits: Amounts = {}
    let dh = 0,
      expansion = 0
    for (const f of fluxes)
      if (f.amount) {
        const v = splitSolvent(fluids, f.rule.liquid, x * f.amount)
        addAmounts(gases, v.gases)
        addAmounts(deposits, v.deposits)
        dh += v.heat
        expansion += v.expansion
      }
    return { fluids, gases, deposits, dh, expansion }
  }
  extra(x: number) {
    const { l, fluxes, bound } = this
    if (!bound) return noExpansion
    const { gases, deposits, fluids, dh, expansion } = this.split(x)
    let c = mixtureCapacity(fluids) + mixtureCapacity(gases) - l.capacity
    for (const key in deposits) c += deposits[key]! * salts.get(key)!.solidCp
    c += fluxes.reduce((n, f) => n + x * f.amount * f.rule.liquidCp, 0)
    return { heat: dh + c * l.temp, c, expansion, sl: Object.values(gases).reduce((a, b) => a + b, 0) }
  }
  after(x: number) {
    const { air, l, heat, deltaCapacity } = this
    const gasCapacity = this.coupled ? air.capacity : 0
    const e = this.extra(x)
    return (
      l.temp +
      (gasCapacity * (air.temp - l.temp) - x * heat - e.heat) /
        (l.capacity + gasCapacity + x * deltaCapacity + e.c)
    )
  }
  gasT(x: number, t: number) {
    const { air, coupled, bound, vaporCapacity } = this
    if (coupled) return t
    const c = x * vaporCapacity + (bound ? mixtureCapacity(this.split(x).gases) : 0)
    return (air.capacity * air.temp + c * t) / (air.capacity + c)
  }
  possible = (x: number) => {
    const { air, fluxes, boiling, sl, id, volume } = this
    const t = this.after(x)
    if (!(t >= -273 && t <= 4000)) return false
    const e = this.extra(x)
    const freed = volume * x - e.expansion
    if (id !== air.id && freed < 0) return false
    const room = air.volumeL + (id === air.id ? freed : 0)
    if (room <= 0) return false
    const bar = gasPressure(1, room, this.gasT(x, t))
    let total = 0
    for (const f of fluxes) {
      const r = f.rule
      const p = saturationBar(r, t) * f.fraction
      total += p
      if (!boiling && f.amount) {
        const v = air.amountSL * (air.fractions[r.gas] ?? 0) + f.amount * x * r.slPerL
        if (p < v * bar) return false
      }
    }
    return !boiling || total >= (air.amountSL + sl * x + e.sl) * bar
  }

  evaporate(
    g: GameState,
    id: number,
    l: LiquidLayer,
    air: AirSample,
    dt: number,
    ratio: number,
    ownedGas: boolean,
    ownedLayer: boolean,
  ) {
    if (!air.volumeL || !l.capacity) return
    this.l = l
    this.id = id
    this.air = air
    this.count = 0
    const { fluxes } = this
    let bubble = 0
    const single = soleSolvent(l.fluids)
    if (single) bubble = this.offer(g, single, 1)
    else {
      const fractions = liquidActivity(l.fluids)
      for (const key of Object.keys(fractions).sort()) bubble += this.offer(g, key, fractions[key]!)
    }
    fluxes.length = this.count
    if (!fluxes.length || !bubble) return
    const boiling = bubble > air.pressure + 1e-7
    const superheat = !boiling
      ? 0
      : fluxes.length === 1
        ? l.temp - boilAt(fluxes[0]!.rule, air.pressure)
        : Math.max(0, Math.log(bubble / Math.max(0.01, air.pressure)) * 25)
    const boilingFlux = boiling ? Math.min(8, 0.25 * (bubble - air.pressure) + 2 * Math.max(0, superheat)) : 0
    let volume = 0,
      sl = 0,
      vaporCapacity = 0,
      deltaCapacity = 0,
      heat = 0
    const vaporUnits = !boiling
      ? 0
      : fluxes.reduce((sum, f) => sum + f.pressure / molesPerUnit(f.rule.liquid), 0)
    let bound = false
    for (const f of fluxes) {
      if (f.deficit <= 1e-7) continue
      const r = f.rule
      // Slow diffusion at low vapour pressure, with no artificial temperature
      // floor. Once boiling, distribute by the equilibrium vapour composition.
      const evaporation = surfaceRate(f.deficit, bubble)
      const rate = boiling
        ? Math.max(evaporation, (boilingFlux * f.pressure) / molesPerUnit(r.liquid) / vaporUnits)
        : evaporation
      const n = Math.min(availableSolvent(l.fluids, r.liquid), rate * ratio * dt)
      if (!(n > 0)) continue
      f.amount = n
      if (n > (l.fluids[r.liquid] ?? 0)) bound = true
      volume += n
      sl += n * r.slPerL
      vaporCapacity += n * r.vaporCp
      deltaCapacity += n * (r.vaporCp - r.liquidCp)
      heat += n * latentAt(r, l.temp)
    }
    if (!(volume > 0)) return
    // An extremely thin film can reach gas temperature many times in one
    // step. Include that finite heat reservoir when evaporating the final
    // fraction, so the film cannot cool without bound on vanishing capacity.
    const coupled =
      air.capacity > 0 && l.capacity * 20 < 85 * ratio * dt && Math.abs(l.temp - air.temp) < 1e-5

    this.coupled = coupled
    this.boiling = boiling
    this.bound = bound
    this.heat = heat
    this.deltaCapacity = deltaCapacity
    this.vaporCapacity = vaporCapacity
    this.volume = volume
    this.sl = sl
    const scale = limitToEquilibrium(1, this.possible)
    if (!(scale > 0)) return
    const temp = this.after(scale)
    const stock = inventory(air, ownedGas)
    if (id !== air.id) pinAir(g, id)
    let left: Amounts
    if (bound) {
      const { fluids, gases, deposits } = this.split(scale)
      left = fluids
      addAmounts(stock, gases)
      addAmounts(g.world.space.materials.released, gases)
      for (const key in deposits) {
        const n = deposits[key]!
        addSolid(g.world.space, id, key, n, temp)
        const m = g.world.space.materials.precipitated
        m[key] = (m[key] ?? 0) + n
      }
    } else {
      // The equilibrium search never increases an offer. If every offer
      // came from free solvent, no bound-solvent products can be released.
      left = ownedLayer ? l.fluids : { ...l.fluids }
      for (const { rule, amount } of fluxes)
        if (amount) {
          const n = left[rule.liquid]!
          assign(left, rule.liquid, n - Math.min(n, scale * amount))
        }
    }
    for (const { rule: r, amount } of fluxes) {
      if (!amount) continue
      const moved = scale * amount
      stock[r.gas] = (stock[r.gas] ?? 0) + moved * r.slPerL
      account(g, id, r, moved, dt)
    }
    const gasTemp = this.gasT(scale, temp)
    replaceLayer(g.world.space, id, l, left, temp, ownedLayer)
    commitAirStock(g, air.id, stock, gasTemp)
  }
}

interface DewRequest {
  r: PhaseRule
  vapor: number
  partial: number
  critical: number
  triple: number
  activity: number
  heat: number
  request: number
  amount: number
}

// On a dry face, components of a miscible film share ONE dew point.
// The incipient film composition equals its molar deposition flux share:
// x_i = p_i / (p*_i + b), sum(x_i) = 1. Immiscible films are independent.
function filmActivities(air: AirSample, t: number) {
  // At least two eligible miscible vapours are needed for a shared film.
  let first: PhaseRule | undefined,
    second: PhaseRule | undefined,
    many = false
  for (const key in air.fractions) {
    const r = vaporRules.get(key)
    if (!r || !FLUIDS[r.liquid]?.miscible) continue
    if (!first) first = r
    else if (!second) second = r
    else {
      many = true
      break
    }
  }
  if (!first || !second) return noActivities
  // Two vapours need no group list or closure. Keep both operands in the
  // gas's insertion order, with exactly the same 32 bisection decisions.
  if (!many) {
    const a = FLUIDS[first.gas]!,
      b = FLUIDS[second.gas]!
    const p = partialPressure(air, first.gas),
      q = partialPressure(air, second.gas)
    if (
      !p ||
      !q ||
      p < (a.triplePBar ?? 0) ||
      q < (b.triplePBar ?? 0) ||
      t >= (a.critTempC ?? Infinity) ||
      t >= (b.critTempC ?? Infinity) ||
      groupOf(first.liquid) !== groupOf(second.liquid)
    )
      return noActivities
    const sa = saturationBar(first, t),
      sb = saturationBar(second, t)
    if (p / sa + q / sb <= 1) return noActivities
    let lo = 0,
      hi = p + q
    for (let step = 0; step < 32; step++) {
      const mid = (lo + hi) / 2
      if (p / (sa + mid) + q / (sb + mid) > 1) lo = mid
      else hi = mid
    }
    return { [first.liquid]: p / (sa + hi), [second.liquid]: q / (sb + hi) }
  }
  const groups = new Map<string, { key: string; p: number; sat: number }[]>()
  for (const key in air.fractions) {
    const r = vaporRules.get(key)
    if (!r || !FLUIDS[r.liquid]?.miscible) continue
    const p = partialPressure(air, key)
    if (!p || p < (FLUIDS[key]!.triplePBar ?? 0) || t >= (FLUIDS[key]!.critTempC ?? Infinity)) continue
    const group = groupOf(r.liquid)
    let list = groups.get(group)
    if (!list) groups.set(group, (list = []))
    list.push({ key: r.liquid, p, sat: saturationBar(r, t) })
  }
  const result: Amounts = {}
  for (const list of groups.values()) {
    if (list.length < 2) continue
    const sum = (b: number) => {
      let total = 0
      for (let i = 0; i < list.length; i++) {
        const a = list[i]!
        total += a.p / (a.sat + b)
      }
      return total
    }
    if (sum(0) <= 1) continue
    let lo = 0,
      hi = list.reduce((n, a) => n + a.p, 0)
    for (let step = 0; step < 32; step++) {
      const b = (lo + hi) / 2
      if (sum(b) > 1) lo = b
      else hi = b
    }
    for (const a of list) result[a.key] = a.p / (a.sat + hi)
  }
  return result
}

// Candidate vapours come from the gas itself, including in a previously
// dry cell. Energy released goes to one wall OR to the receiving liquid.
function planDew(
  g: GameState,
  air: AirSample,
  wall: Panel | undefined,
  cap: number,
  t: number,
  k: number,
  dt: number,
) {
  if (!air.volumeL || !cap || !k || !(dt > 0)) return
  const s = g.world.space
  const layer = wall ? undefined : s.liquids.get(air.id)?.layers.at(-1)
  let activities: Amounts | undefined
  // Gather all requests from one snapshot. In particular two otherwise
  // identical vapours must share a small cold wall equally, regardless of ID.
  let candidates: DewRequest[] | undefined
  for (const key in air.fractions) {
    const r = vaporRules.get(key)
    if (!r) continue
    const vapor = air.amountSL * (air.fractions[key] ?? 0)
    const partial = partialPressure(air, key)
    const def = FLUIDS[key]!
    const critical = def.critTempC ?? Infinity,
      triple = def.triplePBar ?? 0
    if (!(vapor > 0) || t >= critical || partial < triple) continue
    activities ??= layer ? liquidActivity(layer.fluids) : filmActivities(air, t)
    const activity = activities[r.liquid] ?? (layer?.group === groupOf(r.liquid) ? 0 : 1)
    const excess = partial - activity * saturationBar(r, t)
    if (excess <= 1e-7) continue
    const heat = latentAt(r, t) + r.vaporCp * (air.temp - t)
    if (heat <= 0) continue
    const transport = !layer && activity < 1 ? 40 / molesPerUnit(r.liquid) : 1
    const request = Math.min(vapor / r.slPerL, air.volumeL * 0.99, excess * k * dt * transport)
    candidates ??= []
    candidates.push({ r, vapor, partial, critical, triple, activity, heat, request, amount: 0 })
  }
  if (!candidates) return
  return (gasShare: number, coldShare: number) => {
    const room = air.volumeL * gasShare
    for (const f of candidates) {
      f.vapor *= gasShare
      f.request = Math.min(f.request, f.vapor / f.r.slPerL, room * 0.99)
    }
    // Advance to the first dew point, then spend any remaining contact time
    // on the vapours that are still supersaturated. Each round either consumes
    // all remaining time, runs out of room, or retires at least one species.
    let active = candidates
    let sum = 0,
      gained = 0,
      capacity = cap * coldShare,
      remaining = 1
    while (active.length && remaining > 0) {
      let volume = 0,
        heat = 0,
        added = 0
      for (const f of active) {
        volume += f.request
        heat += f.request * f.heat
        if (!wall) added += f.request * f.r.liquidCp
      }
      if (!(volume > 0)) break
      const available = Math.min(remaining, (room * 0.99 - sum) / volume)
      const valid = (f: DewRequest, x: number) => {
        const temp = t + (gained + x * heat) / (capacity + x * added)
        const n = f.amount + x * f.request
        const pressure = (f.partial * (1 - (n * f.r.slPerL) / f.vapor)) / (1 - (sum + x * volume) / room)
        return (
          temp < f.critical &&
          temp <= 10000 &&
          pressure >= f.triple &&
          pressure >= f.activity * saturationBar(f.r, temp)
        )
      }
      const scale = limitToEquilibrium(available, (x) => {
        for (let i = 0; i < active.length; i++) if (!valid(active[i]!, x)) return false
        return true
      })
      const next = scale < available ? active.filter((f) => valid(f, scale + available * 1e-6)) : []
      for (const f of active) f.amount += scale * f.request
      sum += scale * volume
      gained += scale * heat
      capacity += scale * added
      remaining -= scale
      if (next.length === active.length) break
      active = next
    }
    if (!(sum > 0)) return 0
    const stock = airStock(gasShare === 1 ? air : readAir(g, air.id))
    const liquid: Amounts = {}
    for (const { r, amount } of candidates) {
      if (!amount) continue
      stock[r.gas] = Math.max(0, (stock[r.gas] ?? 0) - amount * r.slPerL)
      liquid[r.liquid] = amount
      account(g, air.id, r, -amount, dt)
    }
    commitAirStock(g, air.id, stock, air.temp)
    if (wall) wall.temp += gained / cap
    const outTemp = wall ? t : t + gained / capacity
    if (layer) layer.temp = outTemp
    addLiquid(s, air.id, liquid, outTemp)
    return sum
  }
}
export function condense(...args: Parameters<typeof planDew>) {
  return planDew(...args)?.(1, 1) ?? 0
}

// Competing cold faces reserve the common vapour inventory and plate
// heat capacity by active area. A dry or warm face reserves nothing.
export class DewContacts {
  private gas = new Map<number, number>()
  private cold = new Map<Panel, number>()
  private actions: (() => void)[] = []
  add(
    g: GameState,
    id: number,
    p: Panel,
    cap: number,
    k: number,
    dt: number,
    record: (q: number, g: GameState, p: Panel, id: number, dt: number) => void,
    air = readAir(g, id),
  ) {
    const apply = planDew(g, air, p, cap, p.temp, k, dt)
    if (!apply) return
    this.gas.set(id, (this.gas.get(id) ?? 0) + k)
    this.cold.set(p, (this.cold.get(p) ?? 0) + k)
    this.actions.push(() => {
      const before = p.temp
      apply(k / this.gas.get(id)!, k / this.cold.get(p)!)
      record((before - p.temp) * cap, g, p, id, dt)
    })
  }
  commit() {
    for (const apply of this.actions) apply()
    this.actions.length = 0
    this.gas.clear()
    this.cold.clear()
  }
}

export function headspace(g: GameState, id: number, volume = gasVolume(g.world, id)) {
  const w = g.world,
    s = w.space
  if (volume >= 1e-7) return id
  const top = adjacent(s, id, UP)
  if (
    top < 0 ||
    panelAt(s, id, UP) ||
    gasVolume(w, top) <= 0 ||
    liquidAt(s, top) > 0 ||
    s.deposits.has(top) ||
    !roomOpening(w, id, top, UP)
  )
    return -1
  return top
}

export function phaseContact(
  g: GameState,
  id: number,
  dt: number,
  ratio = areaFactor(g.world.space, UP),
  batch = new SurfaceBatch(),
) {
  let l = g.world.space.liquids.get(id)?.layers.at(-1)
  if (!l || !(dt > 0) || !(ratio > 0)) return
  const volume = gasVolume(g.world, id)
  const top = headspace(g, id, volume)
  if (top < 0) return
  // Surface rate constants are per reference face. Inventory and time
  // remain extensive / physical, including the equilibrium caps.
  const air = (batch.sample = readAir(
    g,
    top,
    false,
    undefined,
    id === top ? volume : undefined,
    batch.sample,
  ))
  const updated = dissolveGas(g, id, top, l, dt * ratio, air, batch.moves)
  let ownedGas = updated !== l
  let ownedLayer = ownedGas && g.world.space.liquids.get(id)?.layers.length === 1
  if (updated !== l) {
    l = updated
    readAir(g, top, false, undefined, undefined, air)
  }
  const q = Math.min(
    (4000 - air.temp) * air.capacity,
    contactHeat(l.temp - air.temp, l.capacity, air.capacity, 85 * ratio, dt),
  )
  if (q && Math.abs(l.temp - air.temp) > 1e-10) {
    l.temp -= q / l.capacity
    commitAirStock(g, top, inventory(air, ownedGas), air.temp + q / air.capacity)
    ownedGas = true
    readAir(g, top, false, undefined, air.volumeL, air)
  }
  if (top === id && condense(g, air, undefined, l.capacity, l.temp, 0.28 * ratio, dt) > 0) {
    // A colder component can condense while another leaves the same
    // interface. Re-read the parcel and use only its remaining enthalpy.
    const film = g.world.space.liquids.get(id)?.layers.at(-1)
    if (!film || film.group !== l.group || Object.keys(film.fluids).length < 2) return
    l = film
    ownedLayer = false
    ownedGas = true
    readAir(g, top, false, undefined, undefined, air)
  }
  batch.evaporate(g, id, l, air, dt, ratio, ownedGas, ownedLayer)
}
