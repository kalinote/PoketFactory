import { isPortClosed } from '@/buildings/masks'
import { hasIntake, isContainer } from '@/buildings/guards'
import { rotate } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { P_ATM_BAR } from '@/data/balance'
import { moduleLimits as spec, type Film } from '@/data/membranes'
import { FLUIDS } from '@/data/fluids'
import { SUBSTANCES } from '@/data/substances'
import { addStock } from '../chemistry/inventory'
import { mixedTemperature } from '../thermal/physics'
import { recordBuildingWork } from '../telemetry'
import { deliveryTier } from './feed'
import { getFluidTotal, getGasTotal } from './properties'
import { stagePorts, outletState } from './stage'
import { pushFluidToTarget } from './transfer'

type Module = Building<'membrane'>
interface FluxTerm {
  key: string
  cap: number
  drive: number
  oppose: number
  resistance: number
}

// Solve the downstream composition and flow together. A nearly empty pipe
// otherwise alternates between two highly selective compositions every tick.
export function membraneFlux(
  feed: Amounts,
  sweep: Amounts,
  feedBar: number,
  backBar: number,
  temp: number,
  film: Film,
  area: number,
  flow: number,
  dt = 1 / 30,
) {
  const permeate: Amounts = {},
    residue: Amounts = {}
  const total = getGasTotal(feed),
    down = getGasTotal(sweep)
  if (total <= 0 || feedBar <= backBar || flow <= 0 || dt <= 0) return { permeate, residue }
  const factor = spec.permeability * area * Math.sqrt(Math.max(50, temp + 273.15) / 298.15)
  const external = P_ATM_BAR + backBar
  const terms: FluxTerm[] = []
  for (const [key, n] of Object.entries(feed)) {
    const fluid = FLUIDS[key]
    if (!fluid || fluid.kind !== 'gas' || n <= 0) continue
    const share = n / total
    const k = factor * (SUBSTANCES[fluid.substance]?.permeance?.[film] ?? 1)
    terms.push({
      key,
      cap: share * flow,
      drive: k * (P_ATM_BAR + feedBar) * share,
      oppose: k * external * (sweep[key] ?? 0),
      resistance: k * external * dt,
    })
  }
  // For a trial total J, the mixed outlet holds V = down + dt*J.
  // Solve j_i = k_i (p_i - P_out (s_i + dt*j_i) / V) per species.
  // Bisection enforces sum(j_i) = J without changing the feed ratios.
  const rate = (term: FluxTerm, volume: number) =>
    Math.min(term.cap, Math.max(0, (term.drive * volume - term.oppose) / (volume + term.resistance)))
  let low = 0,
    high = flow
  for (let i = 0; i < 24; i++) {
    const trial = (low + high) / 2,
      volume = down + dt * trial
    let sum = 0
    for (const term of terms) sum += rate(term, volume)
    if (sum > trial) low = trial
    else high = trial
  }
  const volume = down + (dt * (low + high)) / 2
  for (const term of terms) {
    const cross = rate(term, volume)
    if (cross > 0) permeate[term.key] = cross
    if (cross < term.cap) residue[term.key] = term.cap - cross
  }
  return { permeate, residue }
}

function drain(game: GameState, b: Module, port: ReturnType<typeof outletState>, pass: boolean, dt: number) {
  const dir = pass ? b.dir : rotate(b.dir)
  const map = pass ? b.permeate : b.residue
  const temp = pass ? b.permeateTemp : b.residueTemp
  const pressure = (pass ? b.permeateBar : b.residueBar) ?? 0
  const total = getFluidTotal(map)
  if (!total || isPortClosed(b, dir) || port.back > pressure + 1e-6) return
  const tier = pass ? 'low' : deliveryTier(port.destination, pressure)
  const n = pushFluidToTarget(
    game,
    port.ox,
    port.oy,
    dir,
    map,
    Math.min(total, spec.feed * dt),
    temp ?? 25,
    tier,
    pressure,
  )
  if (n > 0) addStock(map, map, -n / total)
}

function collect(b: Module, pass: boolean, stream: Amounts, seconds: number, temp: number, bar: number) {
  const pool = pass ? b.permeate : b.residue
  const before = getFluidTotal(pool),
    amount = getFluidTotal(stream) * seconds
  if (!amount) return
  const t = pass ? 'permeateTemp' : 'residueTemp'
  const p = pass ? 'permeateBar' : 'residueBar'
  b[t] = mixedTemperature(b[t] ?? temp, pool, temp, stream, seconds)
  b[p] = ((b[p] ?? 0) * before + bar * amount) / (before + amount)
  addStock(pool, stream, seconds)
}

export function stepMembrane(game: GameState, x: number, y: number, b: Module, dt: number) {
  const front = outletState(game, x, y, b.dir),
    side = outletState(game, x, y, rotate(b.dir))
  drain(game, b, front, true, dt)
  drain(game, b, side, false, dt)
  const input = dt > 0 ? stagePorts(game, x, y, b) : null
  const a = getFluidTotal(b.permeate),
    r = getFluidTotal(b.residue)
  b.flux = 0
  b.backBar = front.back
  let tag = '后接加压混合气'
  if (a >= spec.holdup - 1e-6 || r >= spec.holdup - 1e-6)
    tag = a >= r ? '渗透侧满，检查正面出口' : '滞留侧满，检查右侧尾气管'
  else if (input?.kind === 'liquid') tag = '仅接受气体'
  else if (input && side.destination === input.source) tag = '尾气不能直连进料罐'
  else if (input) {
    const { pressure, temp, total, map } = input
    const drop = pressure - Math.max(front.back, side.back)
    const flow = Math.min(spec.feed, drop * spec.conductance, total / dt)
    if (drop <= 0.01) tag = '压差不足，增压或降低出口背压'
    else {
      const dest = front.destination
      const sweep = a
        ? b.permeate
        : isContainer(dest)
          ? dest.fluids
          : hasIntake(dest)
            ? (dest.inFluids ?? {})
            : {}
      const { permeate, residue } = membraneFlux(
        map,
        sweep,
        pressure,
        front.back,
        temp,
        b.film,
        b.area,
        flow,
        dt,
      )
      const flux = getFluidTotal(permeate),
        retained = getFluidTotal(residue)
      // Both sides must have space for the same fraction of the feed.
      const seconds = Math.min(
        dt,
        flux ? (spec.holdup - a) / flux : Infinity,
        retained ? (spec.holdup - r) / retained : Infinity,
      )
      if (seconds > 0 && flux + retained > 0) {
        collect(b, true, permeate, seconds, temp, front.back + Math.min(0.2, drop * 0.25))
        collect(b, false, residue, seconds, temp, pressure)
        input.debit((flux + retained) * seconds)
        b.flux = (flux * seconds) / dt
        tag = '分离中 · 渗透 ' + b.flux.toFixed(1) + ' SL/s'
      }
    }
  }
  recordBuildingWork(b, dt, b.flux > 0, tag)
}
