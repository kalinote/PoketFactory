import type { Amounts } from '@/core/types/material'
import type { ProcessRule } from '@/data/reactions'
import { surfacePreference } from './routes'

interface SurfaceState {
  solids: Amounts
  gas: Amounts
  partial: Amounts
  temp: number
  capacity: number
  exposure: number
  speed: number
  catalyst: number
  tempReduction: number
  room: number
}

// All candidates see the same gas and solid inventory. A single scale
// limits withdrawals and heat before any product becomes available.
export function planSurface(s: SurfaceState, dt: number, rules: readonly ProcessRule[]) {
  const paths: { rule: ProcessRule; weight: number; threshold: number; amount: number }[] = []
  for (const rule of rules) {
    const a = rule.surface
    if (!a || !(s.solids[a.solid] ?? 0)) continue
    const threshold = rule.minTempC - (rule.catalytic ? s.tempReduction : 0)
    if (s.temp < threshold) continue
    if (Object.keys(rule.gasInputs ?? {}).some((k) => !s.gas[k])) continue
    const p = s.partial[a.gas] ?? 0
    const selectivity = surfacePreference(rule, s.gas, s.solids[a.solid] ?? 0, s.temp)
    const weight = ((selectivity * p) / (a.halfPressure + p)) * (rule.catalytic ? s.catalyst : 1)
    if (weight > 0) paths.push({ rule, weight, threshold, amount: 0 })
  }
  if (!paths.length || s.room <= 0 || s.exposure <= 0 || dt <= 0) return null
  paths.sort((a, b) => a.rule.id.localeCompare(b.rule.id))
  const sum = paths.reduce((n, p) => n + p.weight, 0)
  const solids: Amounts = {},
    gas: Amounts = {},
    products: Amounts = {}
  let yieldSL = 0,
    heatNeed = 0,
    floor = -Infinity,
    heat = 0,
    progress = 0
  for (const path of paths) {
    const rule = path.rule
    const a = (dt * s.speed * s.exposure * path.weight) / (Math.max(1, sum) * rule.duration)
    path.amount = a
    progress += a
    for (const [k, n] of Object.entries(rule.solidInputs ?? {})) solids[k] = (solids[k] ?? 0) + a * n
    for (const [k, n] of Object.entries(rule.gasInputs ?? {})) gas[k] = (gas[k] ?? 0) + a * n
    for (const [k, n] of Object.entries(rule.gasOutputs ?? {})) {
      products[k] = (products[k] ?? 0) + a * n
      yieldSL += a * n
    }
    if (rule.heatPerBatch < 0) {
      floor = Math.max(floor, path.threshold)
      heatNeed -= a * rule.heatPerBatch
    }
    heat += a * rule.heatPerBatch
  }
  if (!progress) return null
  let scale = yieldSL ? Math.min(1, s.room / yieldSL) : 1
  for (const [key, n] of Object.entries(solids)) scale = Math.min(scale, (s.solids[key] ?? 0) / n)
  for (const [key, n] of Object.entries(gas)) scale = Math.min(scale, (s.gas[key] ?? 0) / n)
  if (heatNeed) scale = Math.min(scale, (s.capacity * (s.temp - floor + 0.5)) / heatNeed)
  return scale > 0 ? { scale, solids, gas, products, heat, progress, paths } : null
}
