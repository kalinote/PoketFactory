import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import {
  cellLimits,
  cellReactions,
  electrodes,
  leadPair,
  storageSystem,
  type CellReaction,
} from '@/data/electrochem'
import { FLUIDS } from '@/data/fluids'
import { ELECTROCHEM_SYSTEMS, type ElectrochemicalSystem } from '@/data/reactions'
import { hasPerk } from '@/progression/contracts'
import { getFluidTotal } from '../fluid/properties'

type Cell = Building<'cell'>
type Pair = typeof leadPair.charged | typeof leadPair.spent
interface Result {
  system?: ElectrochemicalSystem
  tag: string
  generationKW?: number
  drawKW?: number
  heatKW?: number
  products?: Amounts
}
const count = (b: Cell, pair: Pair) =>
  Math.min(
    b.anode.filter((s) => s.type === pair[0]).length,
    b.cathode.filter((s) => s.type === pair[1]).length,
  )

function convert(b: Cell, from: Pair, to: Pair) {
  const negative = b.anode.find((s) => s.type === from[0])
  const positive = b.cathode.find((s) => s.type === from[1])
  if (!negative || !positive) throw new Error('电极不足')
  negative.type = to[0]
  positive.type = to[1]
}

function adjust(map: Amounts, key: string, amount: number) {
  const value = (map[key] ?? 0) + amount
  if (value < 1e-9) delete map[key]
  else map[key] = value
}

function storage(game: GameState, b: Cell, dt: number, mult: number): Result {
  const p = leadPair
  const system = storageSystem
  const full = count(b, p.charged)
  const empty = count(b, p.spent)
  const total = full + empty
  // The signed fraction belongs to the pair currently converting. Reversing
  // the current first restores that pair, even if no whole spent pair exists.
  const progress = Math.min(full, Math.max(-empty, b.pbRxnProg - b.pbChargeProg))
  const remaining = full - progress
  b.socPct = Math.round((100 * remaining) / total)
  const net = game.world.powerState.networks[b.netId]
  const share = Math.max(
    1,
    net?.batteryCount ||
      net?.nodes.filter(
        ({ b: other }) => other.type === 'cell' && (count(other, p.charged) || count(other, p.spent)),
      ).length ||
      1,
  )
  const surplus = (net?.baseSupply ?? 0) - (net?.baseDemand ?? 0)
  const charge = b.cellMode === 'charge' || (b.cellMode === 'auto' && surplus > 5)
  const discharge = b.cellMode === 'discharge' || (b.cellMode === 'auto' && surplus < -1)
  const idle = (tag: string) => ({ system, tag })
  if (!charge && !discharge) return idle('铅酸待机 · 监测电网')
  const available = charge ? total - remaining : remaining
  if (available < 1e-8) return idle(charge ? '已充满' : '已放空')
  const maxKW = (charge ? p.chargeKW : system.maxKW) * mult
  const budget = charge
    ? Math.min(maxKW, (Math.max(0, surplus) * (b.cellMode === 'auto' ? 0.9 : 1)) / share)
    : b.cellMode === 'auto'
      ? Math.min(maxKW, -surplus / share)
      : maxKW
  if (budget <= 0) return idle('等待电网余电')
  const seconds = charge ? p.chargeSeconds : p.dischargeSeconds
  const nominal = charge ? p.chargeKW : system.maxKW
  const fluid = charge ? (b.electrolyte.water ?? 0) / p.water : (b.electrolyte.h2so4 ?? 0) / p.acid
  if (fluid <= 0) return idle(charge ? '充电缺水' : '放电缺硫酸')
  const room = charge
    ? Math.max(0, cellLimits.liquid - getFluidTotal(b.electrolyte)) / (p.acid - p.water)
    : Infinity
  const step = Math.min(available, fluid, room, (dt * budget) / (seconds * nominal))
  if (step < 1e-10) return idle('电解液槽已满')
  const delta = charge ? -step : step
  adjust(b.electrolyte, 'h2so4', -p.acid * delta)
  adjust(b.electrolyte, 'water', p.water * delta)
  let next = progress + delta
  while (next >= 1 - 1e-9) {
    convert(b, p.charged, p.spent)
    next--
  }
  while (next <= -1 + 1e-9) {
    convert(b, p.spent, p.charged)
    next++
  }
  if (Math.abs(next) < 1e-9) next = 0
  b.pbRxnProg = Math.max(0, next)
  b.pbChargeProg = Math.max(0, -next)
  b.socPct = Math.round((100 * (remaining - delta)) / total)
  const load = (step * seconds) / dt
  const power = load * nominal
  return {
    system,
    tag: charge ? '铅酸充电' : '铅酸放电',
    drawKW: charge ? power : 0,
    generationKW: charge ? 0 : power,
    heatKW: load * (charge ? p.chargeHeat : p.dischargeHeat),
    products: charge ? { h2so4: (p.acid * step) / dt } : { water: (p.water * step) / dt },
  }
}

function consume(b: Cell, rule: CellReaction, dt: number, mult: number): Result {
  const system = ELECTROCHEM_SYSTEMS[rule.system]!
  const input = (key: string) => (FLUIDS[key]?.kind === 'gas' ? b.gasIn : b.electrolyte)
  const output = (key: string) => (FLUIDS[key]?.kind === 'gas' ? b.gasOutBuf : b.liqOutBuf)
  let extent = dt
  for (const [k, rate] of Object.entries(rule.inputs)) extent = Math.min(extent, (input(k)[k] ?? 0) / rate)
  const pair = rule.pair
  if (pair) {
    const plates = b.anode.filter((s) => s.type === pair.negative).length
    extent = Math.min(extent, (plates - b.ironConsFrac) * pair.life)
  }
  for (const buffer of [b.gasOutBuf, b.liqOutBuf]) {
    const rate = Object.entries(rule.outputs).reduce((sum, [k, v]) => sum + (output(k) === buffer ? v : 0), 0)
    if (!rate) continue
    const room =
      (buffer === b.gasOutBuf ? cellLimits.gasProduct : cellLimits.liquidProduct) - getFluidTotal(buffer)
    if (room < 1e-8) return { system, tag: buffer === b.gasOutBuf ? '气体副产物堵塞' : '液体副产物堵塞' }
    extent = Math.min(extent, room / rate)
  }
  if (extent <= 0) return { system, tag: '等待进料' }
  for (const [k, rate] of Object.entries(rule.inputs)) adjust(input(k), k, -extent * rate)
  const products: Amounts = {}
  for (const [k, rate] of Object.entries(rule.outputs)) {
    adjust(output(k), k, extent * rate)
    products[k] = (rate * extent) / dt
  }
  if (pair) {
    b.ironConsFrac += extent / pair.life
    while (b.ironConsFrac >= 1 - 1e-9) {
      b.anode.splice(
        b.anode.findIndex((s) => s.type === pair.negative),
        1,
      )
      b.ironConsFrac = Math.max(0, b.ironConsFrac - 1)
    }
  }
  const kw =
    rule.solvent && (b.electrolyte.h2so4 ?? 0) < rule.solvent.minimum ? rule.solvent.waterKW : system.maxKW
  return {
    system,
    tag: system.name + (b.temp > 105 ? ' · 过热' : ''),
    generationKW: (kw * mult * extent) / dt,
    heatKW: (rule.heat * extent) / dt,
    products,
  }
}

export function reactCell(game: GameState, b: Cell, dt: number): Result {
  b.socPct = 0
  if (dt <= 0) return { tag: '待机' }
  const temp =
    b.temp < 15
      ? Math.max(0.55, 0.55 + ((b.temp + 20) * 0.45) / 35)
      : Math.max(0.7, 1 - Math.max(0, b.temp - 105) * 0.004)
  const mult = temp * (hasPerk(game, 'electrochem_catalyst') ? 1.25 : 1)
  const carrier = [...b.anode, ...b.cathode].some((s) => electrodes[s.type])
  const hasStorage = count(b, leadPair.charged) + count(b, leadPair.spent) > 0
  let hint = '等待电极与电解液'
  for (const rule of cellReactions) {
    if (rule.pair) {
      if (hasStorage) break
      if (
        !b.anode.some((s) => s.type === rule.pair?.negative) ||
        !b.cathode.some((s) => s.type === rule.pair?.positive)
      )
        continue
      if (!(b.electrolyte.h2so4 ?? 0)) hint = '缺少硫酸'
    }
    if (!Object.keys(rule.inputs).every((k) => (b.gasIn[k] ?? b.electrolyte[k] ?? 0) > 1e-9)) continue
    if (!carrier) return { tag: '缺少电极载体' }
    if (rule.solvent && Math.max(b.electrolyte.water ?? 0, b.electrolyte.h2so4 ?? 0) < rule.solvent.minimum) {
      hint = '缺少电解液（硫酸或水）'
      continue
    }
    return consume(b, rule, dt, mult)
  }
  if (hasStorage) return storage(game, b, dt, mult)
  if (b.anode.some((s) => s.type === 'lead_ingot')) hint = '缺少正极 PbO₂'
  else if (b.cathode.some((s) => s.type === 'pbo2')) hint = '缺少负极 Pb'
  else if (b.anode.some((s) => s.type === 'iron_ingot') && hint === '等待电极与电解液')
    hint = '正极需铜锭或煤'
  return { tag: hint }
}
