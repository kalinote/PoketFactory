import type { GameState } from '@/core/types/game'
import type { LiquidLayer } from '@/core/types/space'
import { airStock, readAir, setAirStock } from '../environment/air'
import { absorption, gasTransfers, saltTransfers, transferGas, transferSalt } from '../fluid/solutions'
import { salts } from '../fluid/solids'
import { mixtureCapacity } from '../thermal/physics'
import { addSolid, takeSolid } from './fusion'
import { receivingRoom, reserveVolume } from './liquid'
import { pinAir, replaceLayer } from './matter'

// Only the exposed layer exchanges gas. All absorbed parcels enter at
// gas temperature and all released parcels leave at the final liquid temperature.
export function dissolveGas(g: GameState, id: number, top: number, l: LiquidLayer, dt: number) {
  if (!absorption.some((a) => l.fluids[a.key] || l.fluids[a.solvent])) return l
  const air = readAir(g, top),
    stock = airStock(air)
  const moves = gasTransfers(l.fluids, stock, air.volumeL, l.temp, air.temp, dt)
  if (!moves.length) return l
  const fluids = { ...l.fluids }
  let heat = 0,
    consumed = 0,
    released = 0
  for (const { rule, n } of moves) {
    transferGas(rule, fluids, stock, n)
    const c = mixtureCapacity({ [rule.gas]: Math.abs(n) })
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
  setAirStock(g, top, stock, gasTemp)
  for (const { rule, n } of moves) {
    const m = n > 0 ? s.materials.absorbed : s.materials.released
    m[rule.gas] = (m[rule.gas] ?? 0) + Math.abs(n)
  }
  return s.liquids.get(id)!.layers.at(-1)!
}

export function dissolveSolids(g: GameState, id: number) {
  const s = g.world.space,
    layers = s.liquids.get(id)?.layers
  if (!layers) return
  for (const l of layers) {
    const bed = layers[0] === l ? s.deposits.get(id) : undefined
    if (!bed && !Object.keys(l.fluids).some((key) => salts.has(key))) continue
    const { moves, expansion } = saltTransfers(l.fluids, bed?.amounts, l.temp, receivingRoom(g, id, 12))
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
    const temp = (l.capacity * l.temp + added * (bed?.temp ?? 0) + heat) / (l.capacity + added)
    if (!(temp >= -273 && temp <= 10000)) continue
    if (expansion > 0) reserveVolume(g, id, expansion, 12)
    if (expansion) pinAir(g, id)
    // Withdraw old solids first. Deposits formed this pass cannot be used
    // again until the next pass or supply heat to their own dissolution.
    for (const { rule, n } of moves) if (n > 0) takeSolid(s, id, rule.key, n, bed!.temp)
    for (const { rule, n } of moves) {
      if (!n) continue
      if (n < 0) addSolid(s, id, rule.key, -n, temp)
      const m = n > 0 ? s.materials.dissolved : s.materials.precipitated
      m[rule.key] = (m[rule.key] ?? 0) + Math.abs(n)
    }
    replaceLayer(s, id, l, fluids, temp)
  }
}
