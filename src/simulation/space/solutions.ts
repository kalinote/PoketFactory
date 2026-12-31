import type { GameState } from '@/core/types/game'
import type { LiquidLayer } from '@/core/types/space'
import { FLUIDS } from '@/data/fluids'
import { airStock, readAir, commitAirStock } from '../environment/air'
import {
  absorption,
  type GasMove,
  gasTransfers,
  saltTransfers,
  transferGas,
  transferSalt,
} from '../fluid/solutions'
import { salts } from '../fluid/solids'
import { mixtureCapacity, componentHeat, FLUID_HEAT_SCALE } from '../thermal/physics'
import { addSolid, takeSolid } from './fusion'
import { receivingRoom, reserveVolume } from './liquid'
import { pinAir, replaceLayer } from './matter'

// Only the exposed layer exchanges gas. All absorbed parcels enter at
// gas temperature and all released parcels leave at the final liquid temperature.
export function dissolveGas(
  g: GameState,
  id: number,
  top: number,
  l: LiquidLayer,
  dt: number,
  air = readAir(g, top),
  scratch?: GasMove[],
) {
  if (!air.volumeL) return l
  let possible = false
  for (const a of absorption) {
    if (l.fluids[a.key] || (l.fluids[a.solvent] && air.fractions[a.gas])) {
      possible = true
      break
    }
  }
  if (!possible) return l
  const stock = airStock(air)
  const moves = gasTransfers(l.fluids, stock, air.volumeL, l.temp, air.temp, dt, false, Infinity, scratch)
  if (!moves.length) return l
  const fluids = { ...l.fluids }
  let heat = 0,
    consumed = 0,
    released = 0
  for (const { rule, n } of moves) {
    transferGas(rule, fluids, stock, n)
    const c = componentHeat(Math.abs(n), FLUIDS[rule.gas]!) * FLUID_HEAT_SCALE
    if (n > 0) consumed += c
    else released += c
    heat += n * rule.heat
  }
  const temp = (l.capacity * l.temp + heat + consumed * air.temp) / (mixtureCapacity(fluids) + released)
  if (!(temp >= -273 && temp <= 4000)) return l
  const remaining = Math.max(0, air.capacity - consumed)
  const gasTemp = released ? (remaining * air.temp + released * temp) / (remaining + released) : air.temp
  const s = g.world.space
  replaceLayer(s, id, l, fluids, temp)
  commitAirStock(g, top, stock, gasTemp)
  for (const { rule, n } of moves) {
    const m = n > 0 ? s.materials.absorbed : s.materials.released
    m[rule.gas] = (m[rule.gas] ?? 0) + Math.abs(n)
  }
  return s.liquids.get(id)!.layers.at(-1)!
}

function containsSalt(l: LiquidLayer) {
  for (const key in l.fluids) if (salts.has(key)) return true
  return false
}
export function dissolveSolids(g: GameState, id: number) {
  const s = g.world.space,
    layers = s.liquids.get(id)?.layers
  if (!layers) return
  for (const l of layers) {
    const bed = layers[0] === l ? s.deposits.get(id) : undefined
    const grains = s.grains
      .get(id)
      ?.filter((a) => !a.line && a.face === undefined && (a.settled ? layers[0] === l : l.group === a.group))
    if (!grains?.length && !bed && !containsSalt(l)) continue
    const dry = grains?.length ? { ...bed?.amounts } : bed?.amounts
    if (grains && dry)
      for (const a of grains) dry[a.key] = (dry[a.key] ?? 0) + a.amount / salts.get(a.key)!.solidRatio
    const { moves, expansion } = saltTransfers(l.fluids, dry, l.temp, receivingRoom(g, id, 12))
    if (!moves.some((m) => m.n)) continue
    const fluids = { ...l.fluids }
    let heat = 0,
      added = 0
    for (const { rule, n } of moves) {
      if (!n) continue
      transferSalt(rule.key, fluids, n)
      added += Math.max(0, n) * rule.solidCp
      heat += n * rule.heat
    }
    const fractions = new Map(
      moves.filter((m) => m.n > 0).map(({ rule, n }) => [rule.key, Math.min(1, n / dry![rule.key]!)]),
    )
    let sensible = added * (bed?.temp ?? 0)
    if (grains)
      for (const a of grains) {
        const salt = salts.get(a.key)!
        sensible +=
          (((fractions.get(a.key) ?? 0) * a.amount) / salt.solidRatio) *
          salt.solidCp *
          (a.temp - (bed?.temp ?? 0))
      }
    const temp = (l.capacity * l.temp + sensible + heat) / (l.capacity + added)
    if (!(temp >= -273 && temp <= 10000)) continue
    if (expansion > 0) reserveVolume(g, id, expansion, 12)
    if (expansion) pinAir(g, id)
    // Withdraw old solids first. Deposits formed this pass cannot be used
    // again until the next pass or supply heat to their own dissolution.
    if (bed)
      for (const [key, f] of fractions) {
        const amount = bed.amounts[key]
        if (amount) takeSolid(s, id, key, f * amount, bed.temp)
      }
    if (grains?.length && fractions.size) {
      for (const a of grains) a.amount *= 1 - (fractions.get(a.key) ?? 0)
      const left = s.grains.get(id)!.filter((a) => a.amount > 0)
      if (left.length) s.grains.set(id, left)
      else s.grains.delete(id)
    }
    for (const { rule, n } of moves) {
      if (!n) continue
      if (n < 0) addSolid(s, id, rule.key, -n, temp)
      const m = n > 0 ? s.materials.dissolved : s.materials.precipitated
      m[rule.key] = (m[rule.key] ?? 0) + Math.abs(n)
    }
    replaceLayer(s, id, l, fluids, temp)
  }
}
