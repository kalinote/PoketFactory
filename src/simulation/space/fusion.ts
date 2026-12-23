import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { Space } from '@/core/types/space'
import { fusionRules } from '@/data/phase'
import { fusionBatches, planFusion } from '../fluid/fusion'
import { cellVolume } from '@/world/space/geometry'
import { salts, solidStock } from '../fluid/solids'
import { depositEnthalpy } from '../fluid/balance'
import { addLiquid, pinAir, replaceLayer } from './matter'
import { reserveVolume, receivingRoom, surface } from './liquid'

export function addSolid(s: Space, id: number, key: string, n: number, temp: number) {
  const old = s.deposits.get(id)
  const d = solidStock({ [key]: n }, temp)
  if (!old) {
    s.deposits.set(id, d)
    return
  }
  const amounts = { ...old.amounts, [key]: (old.amounts[key] ?? 0) + n }
  s.deposits.set(
    id,
    solidStock(amounts, old.temp + ((temp - old.temp) * d.capacity) / (old.capacity + d.capacity)),
  )
}

// Creative solid feed is measured in displaced L, not liquid equivalents.
export function injectSolid(g: GameState, id: number, key: string, liters: number, temp: number) {
  const form = fusionRules.get(key) ?? salts.get(key)
  if (!form || !(liters > 0) || !Number.isFinite(liters) || !(temp >= -273 && temp <= 10000)) return 0
  const v = reserveVolume(g, id, liters, 12)
  if (v > 0) {
    const n = v / form.solidRatio
    addSolid(g.world.space, id, key, n, temp)
    g.world.space.ledger.carriedIn += depositEnthalpy(solidStock({ [key]: n }, temp))
    const log = g.world.space.materials.solidIn
    log[key] = (log[key] ?? 0) + n
  }
  return v
}

export function takeSolid(s: Space, id: number, key: string, n: number, temp: number) {
  const d = s.deposits.get(id)!
  const amounts = { ...d.amounts }
  const left = amounts[key]! - n
  if (left > 0) amounts[key] = left
  else delete amounts[key]
  if (Object.keys(amounts).length) s.deposits.set(id, solidStock(amounts, temp))
  else s.deposits.delete(id)
}

export function exchangeSolids(g: GameState, id: number, dt: number) {
  if (!(dt > 0)) return
  const w = g.world,
    s = w.space
  let pressure: number | undefined
  const absolute = () => (pressure ??= surface(g, id).head)
  const room = () => receivingRoom(g, id, 12)
  const limit = cellVolume(w, id) * 0.25 * dt
  const bed = s.deposits.get(id)
  const melting = bed ? fusionBatches(bed.amounts, bed.temp, absolute, -1, 1e-6) : []
  const cooling = new Set<string>()
  for (const initial of s.liquids.get(id)?.layers ?? []) {
    let l = initial
    for (const batch of fusionBatches(initial.fluids, initial.temp, absolute, 1, 1e-6)) {
      const plan = planFusion(batch, l.temp, l.capacity, limit, room)
      if (!plan) continue
      if (plan.expansion > 0) reserveVolume(g, id, plan.expansion, 12)
      pinAir(g, id)
      const left = { ...l.fluids }
      for (const { rule, stock } of batch.parts) {
        const key = rule.liquid,
          n = stock * plan.fraction
        const rest = stock - n
        if (rest > 0) left[key] = rest
        else delete left[key]
        cooling.add(key)
        addSolid(s, id, key, n, plan.temp)
        s.materials.frozen[key] = (s.materials.frozen[key] ?? 0) + n
      }
      replaceLayer(s, id, l, left, plan.temp)
      const current = s.liquids.get(id)?.layers.find((layer) => layer.group === initial.group)
      if (!current) break
      l = current
    }
  }
  for (const batch of melting) {
    const current = s.deposits.get(id)
    if (!current) break
    // A parcel frozen above cannot loan out its latent heat twice.
    const parts = batch.parts.filter((p) => !cooling.has(p.rule.liquid))
    if (!parts.length) continue
    const plan = planFusion({ ...batch, parts }, current.temp, current.capacity, limit, room)
    if (!plan) continue
    if (plan.expansion > 0) reserveVolume(g, id, plan.expansion, 12)
    pinAir(g, id)
    const fluid: Amounts = {}
    for (const { rule, stock } of parts) {
      const key = rule.liquid,
        n = stock * plan.fraction
      takeSolid(s, id, key, n, plan.temp)
      fluid[key] = n
      s.materials.melted[key] = (s.materials.melted[key] ?? 0) + n
    }
    addLiquid(s, id, fluid, plan.temp)
  }
}
