import type { Amounts } from '@/core/types/material'
import type { EnergyReading } from '@/core/types/building'
import { CELL_MAX_KW } from '@/data/balance'
import { electrodeProperties, type Couple } from '@/data/electrochem'
import { FLUIDS } from '@/data/fluids'

export type ElectricalReading = NonNullable<EnergyReading['electrical']>
export interface CellState {
  anode: string[]
  cathode: string[]
  gas: Amounts
  liquid: Amounts
  wear: Amounts
  gasRoom: number
  liquidRoom: number
  availableKW: number
  speed: number
}

export function terminal(pair: Couple, resistance = 0, surfaceLoss = 0) {
  const { openV, donor } = pair
  const lossV = donor.lossV + resistance * donor.resistanceV + surfaceLoss
  return { openV, lossV, terminalV: Math.max(0, openV - lossV) }
}

export function externalDrive(pair: Couple, voltage: number, headroom: number) {
  const threshold = pair.openV + pair.donor.lossV
  return pair.reversible && headroom > 0 ? Math.min(1, Math.max(0, (voltage - threshold) / headroom)) : 0
}

export function electricalReading(
  pair: Couple,
  volts: number,
  kw: number,
  reverse = false,
): ElectricalReading {
  const currentKA = volts > 0 ? kw / volts : 0
  return {
    openV: pair.openV,
    terminalV: volts,
    currentKA,
    lossV: Math.abs(volts - pair.openV),
    oxidation: reverse ? pair.positive.label : pair.negative.label,
    reduction: reverse ? pair.negative.label : pair.positive.label,
  }
}

function electrolyte(state: CellState, pair: Couple) {
  let resistance = Infinity
  for (const [key, n] of Object.entries(state.liquid)) {
    const medium = FLUIDS[key]?.electrolyte
    if (n <= 0 || !medium || n < pair.donor.minMedium || (pair.acceptor.hydrogenSurface && !medium.acid))
      continue
    resistance = Math.min(resistance, medium.resistance)
  }
  return resistance
}

// A neutral fuel membrane has a built-in return contact. A dissolving
// plate needs a separate current collector on the opposite side.
function contacts(state: CellState, pair: Couple) {
  const { donor, acceptor } = pair
  if (donor.plate && !state.anode.includes(donor.plate)) return []
  if (acceptor.plate && !state.cathode.includes(acceptor.plate)) return []
  if (acceptor.hydrogenSurface)
    return [...new Set(state.cathode)].sort().flatMap((key) => {
      const surface = electrodeProperties(key)?.hydrogen
      return surface ? [{ key, ...surface }] : []
    })
  const collector = donor.plate ? state.cathode : [...state.cathode, ...state.anode]
  const key = [...collector].sort().find((k) => electrodeProperties(k))
  return key ? [{ key, lossV: 0, wear: 1 }] : []
}

export interface Discharge {
  pair: Couple
  collector: string
  changes: Amounts
  wear: number
  power: number
  heat: number
  electrical: ElectricalReading
  reason: string
}

// Proposals do not touch the world. Competing compatible half-reactions
// are ranked by the power actually deliverable under all local constraints.
export function selectDischarge(s: CellState, pairs: readonly Couple[], dt: number) {
  let best: Discharge | undefined
  let hint = '等待电极与电解液'
  for (const pair of pairs) {
    if (pair.negative.spent || pair.positive.spent) continue
    const { donor, change } = pair
    if (donor.plate && !s.anode.includes(donor.plate)) continue
    const feeds = Object.entries(change).filter(([, n]) => n < 0)
    const missing = feeds.find(([key]) => !(s.gas[key] ?? s.liquid[key] ?? 0))
    if (missing) {
      if (donor.plate && FLUIDS[missing[0]]?.kind === 'liquid') hint = '缺少' + FLUIDS[missing[0]]?.name
      continue
    }
    const resistance = electrolyte(s, pair)
    if (!Number.isFinite(resistance)) {
      hint = '缺少可导电介质'
      continue
    }
    const surfaces = contacts(s, pair)
    if (!surfaces.length) {
      hint = donor.plate ? '缺少兼容正极' : '缺少电极载体'
      continue
    }
    for (const surface of surfaces) {
      const { terminalV, lossV } = terminal(pair, resistance, surface.lossV)
      if (terminalV <= 0) {
        hint = '电势差不足'
        continue
      }
      const rated = +(terminalV * donor.currentKA).toFixed(6)
      const frequency = donor.electronRate / pair.electrons
      const wearRate = (donor.wearPerSecond ?? 0) * surface.wear
      let seconds = dt * s.speed
      let reason = ''
      function limit(max: number, msg: string) {
        if (max < seconds) {
          seconds = Math.max(0, max)
          reason = msg
        }
      }
      limit((dt * CELL_MAX_KW) / rated, '额定功率')
      limit((dt * s.availableKW) / rated, s.availableKW > 0 ? '负载受限' : '开路 · 等待负载')
      let gasYield = 0,
        liquidYield = 0
      for (const [k, n] of Object.entries(change)) {
        const gas = FLUIDS[k]?.kind === 'gas'
        if (n < 0)
          limit(((gas ? s.gas : s.liquid)[k] ?? 0) / (-n * frequency), '缺少' + (FLUIDS[k]?.name ?? k))
        else if (gas) gasYield += n
        else liquidYield += n
      }
      if (gasYield) limit(s.gasRoom / (gasYield * frequency), '气体副产物堵塞')
      if (liquidYield) limit(s.liquidRoom / (liquidYield * frequency), '液体副产物堵塞')
      if (donor.plate && wearRate > 0) {
        const plates = s.anode.filter((k) => k === donor.plate).length
        limit((plates - (s.wear[donor.plate] ?? 0)) / wearRate, '负极耗尽')
      }
      if (seconds < 1e-10) seconds = 0
      const power = dt > 0 ? (rated * seconds) / dt : 0
      if (
        best &&
        (best.power > power ||
          (best.power === power &&
            (best.pair.openV > pair.openV ||
              (best.pair.openV === pair.openV &&
                [best.pair.negative.id, best.pair.positive.id, best.collector].join('/') <=
                  [pair.negative.id, pair.positive.id, surface.key].join('/')))))
      )
        continue
      const changes: Amounts = {}
      if (seconds > 0) for (const [k, n] of Object.entries(change)) changes[k] = n * frequency * seconds
      const electrical = electricalReading(pair, power ? terminalV : pair.openV, power)
      best = {
        pair,
        collector: surface.key,
        changes,
        power,
        wear: seconds * wearRate,
        heat: lossV * electrical.currentKA,
        electrical,
        reason,
      }
    }
  }
  return { best, hint }
}
