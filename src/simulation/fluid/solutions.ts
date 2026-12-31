import type { Amounts } from '@/core/types/material'
import { FLUIDS, SOLUTIONS } from '@/data/fluids'
import { salts } from './solids'

export const absorption = Object.entries(SOLUTIONS)
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  .flatMap(([key, s]) => (s.absorption ? [{ key, solvent: s.solvent, ...s.absorption }] : []))

export function assign(stock: Amounts, key: string, value: number) {
  if (value > 0) stock[key] = value
  else delete stock[key]
}

// Closed-form equilibrium with a finite gas supply. Both a tank and a
// spatial contact use this same partial pressure / solvent loading model.
function gasExchange(
  a: (typeof absorption)[number],
  liquid: Amounts,
  gas: Amounts,
  volume: number,
  temp: number,
  gasTemp: number,
  dt: number,
  vent = false,
  room = Infinity,
) {
  const loaded = liquid[a.key] ?? 0,
    fresh = liquid[a.solvent] ?? 0,
    free = gas[a.gas] ?? 0
  if (!volume || (!loaded && (!fresh || !free || vent))) return 0
  const solvent = fresh + loaded,
    def = FLUIDS[a.solvent]!
  const ratio =
    vent || (!def.phaseLimit && temp >= def.boilC) || temp <= def.meltC
      ? 0
      : (((a.affinity * Math.exp((25 - temp) / a.tempScale) * solvent) / volume) * (gasTemp + 273.15)) /
        298.15
  const inventory = free + loaded * a.slPerL
  const target = Math.min(solvent * a.slPerL, inventory * (ratio === Infinity ? 1 : ratio / (1 + ratio)))
  const rate = (target - loaded * a.slPerL) * -Math.expm1(-a.rate * dt)
  return Math.min(free, fresh * a.slPerL, Math.max(-room, -loaded * a.slPerL, rate))
}

export function transferGas(a: (typeof absorption)[number], liquid: Amounts, gas: Amounts, n: number) {
  assign(liquid, a.solvent, (liquid[a.solvent] ?? 0) - n / a.slPerL)
  assign(liquid, a.key, (liquid[a.key] ?? 0) + n / a.slPerL)
  assign(gas, a.gas, (gas[a.gas] ?? 0) - n)
}

export function solubility(points: readonly (readonly [number, number])[], temp: number) {
  let [t, c] = points[0]!
  if (temp <= t) return c
  for (let i = 1; i < points.length; i++) {
    const [next, n] = points[i]!
    if (temp <= next) return c + ((n - c) * (temp - t)) / (next - t)
    t = next
    c = n
  }
  return c
}

// Use fresh solvent and nominal loaded stock as two basis quantities,
// so arbitrary concentration travels through ordinary liquid ports intact.
function saltExchange(key: string, stock: Amounts, dry: number, temp: number) {
  const salt = salts.get(key)!
  const free = stock[salt.solvent] ?? 0
  const bound = stock[key] ?? 0
  const kg = availableSolvent(stock, salt.solvent) * FLUIDS[salt.solvent]!.density
  const target = (kg * solubility(salt.solubility, temp)) / salt.kg
  return Math.min(dry, free / salt.solventL, Math.max(-bound, target - bound))
}

export function transferSalt(key: string, stock: Amounts, n: number) {
  const salt = salts.get(key)!
  assign(stock, salt.solvent, (stock[salt.solvent] ?? 0) - n * salt.solventL)
  assign(stock, key, (stock[key] ?? 0) + n)
}

export function availableSolvent(stock: Amounts, key: string) {
  let total = stock[key] ?? 0
  for (const k in stock) if (SOLUTIONS[k]?.solvent === key) total += stock[k]! * (salts.get(k)?.solventL ?? 1)
  return total
}

// When the last free solvent evaporates, reserve precisely the bound
// solvent needed. The corresponding solid or gas remains in the system.
export function splitSolvent(stock: Amounts, key: string, amount: number) {
  let need = amount - (stock[key] ?? 0)
  const deposits: Amounts = {},
    gases: Amounts = {}
  let heat = 0,
    expansion = 0
  if (need > 0) {
    const bound = availableSolvent(stock, key) - (stock[key] ?? 0)
    const fraction = bound ? Math.min(1, need / bound) : 0
    for (const k of Object.keys(stock)) {
      const sol = SOLUTIONS[k]
      if (sol?.solvent !== key) continue
      const n = stock[k]! * fraction
      if (salts.has(k)) {
        transferSalt(k, stock, -n)
        deposits[k] = n
        heat += n * salts.get(k)!.heat
        expansion += n * salts.get(k)!.expansion
      } else if (sol.absorption) {
        const a = sol.absorption
        transferGas({ ...a, key: k, solvent: key }, stock, gases, -n * a.slPerL)
        heat += n * a.slPerL * a.heat
      }
    }
  }
  need = stock[key] ?? 0
  const moved = Math.min(need, amount)
  assign(stock, key, need - moved)
  return { deposits, gases, heat, moved, expansion }
}
// Every proposal sees the same free solvent and partial pressures.
// Released material becomes available on the next pass, never twice.
export type GasMove = { rule: (typeof absorption)[number]; n: number }
export function gasTransfers(
  liquid: Amounts,
  gas: Amounts,
  volume: number,
  temp: number,
  gasTemp: number,
  dt: number,
  vent = false,
  room = Infinity,
  moves: GasMove[] = [],
) {
  let count = 0
  for (const rule of absorption) {
    if (!liquid[rule.key] && !liquid[rule.solvent]) continue
    const n = gasExchange(rule, liquid, gas, volume, temp, gasTemp, dt, vent, room)
    if (Math.abs(n) < 1e-10) continue
    const entry = moves[count++]
    if (entry) {
      entry.rule = rule
      entry.n = n
    } else moves.push({ rule, n })
  }
  moves.length = count
  if (moves.length === 0) return moves
  // An isolated exchange has no competing offers. Keep the quota division
  // even here, since n / slPerL may be one ulp above the available solvent.
  if (moves.length === 1) {
    const move = moves[0]!,
      { rule, n } = move
    move.n *=
      n < 0
        ? Math.min(1, room / -n)
        : Math.min(1, liquid[rule.solvent]! / (n / rule.slPerL), gas[rule.gas]! / n)
    return moves
  }
  const solventDemand: Amounts = {},
    gasDemand: Amounts = {}
  let released = 0
  for (const { n, rule } of moves) {
    if (n < 0) released -= n
    else {
      solventDemand[rule.solvent] = (solventDemand[rule.solvent] ?? 0) + n / rule.slPerL
      gasDemand[rule.gas] = (gasDemand[rule.gas] ?? 0) + n
    }
  }
  for (const move of moves) {
    const { solvent, gas: key } = move.rule
    move.n *=
      move.n < 0
        ? Math.min(1, room / released)
        : Math.min(1, liquid[solvent]! / solventDemand[solvent]!, gas[key]! / gasDemand[key]!)
  }
  return moves
}

type SaltRule = NonNullable<ReturnType<typeof salts.get>>
export function saltTransfers(stock: Amounts, dry: Amounts | undefined, temp: number, room: number) {
  const moves: { rule: SaltRule; n: number }[] = []
  const demand: Amounts = {}
  for (const [key, rule] of salts) {
    if (!stock[key] && !dry?.[key]) continue
    const n = saltExchange(key, stock, dry?.[key] ?? 0, temp)
    if (Math.abs(n) < 1e-10) continue
    moves.push({ rule, n })
    if (n > 0) demand[rule.solvent] = (demand[rule.solvent] ?? 0) + n * rule.solventL
  }
  let expansion = 0
  for (const m of moves) {
    if (m.n > 0) m.n *= Math.min(1, stock[m.rule.solvent]! / demand[m.rule.solvent]!)
    expansion -= m.n * m.rule.expansion
  }
  const factor = expansion > room ? Math.max(0, room / expansion) : 1
  if (factor < 1) for (const m of moves) m.n *= factor
  return { moves, expansion: expansion * factor }
}
