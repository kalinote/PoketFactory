import { chargeLevel, feedCarrier, feedLoads } from './feedSolutions'
import { mixedTemperature } from '../thermal/physics'
import type { Chamber, Building, IntakeMachine } from '@/core/types/building'
import type { Amounts, FluidKind } from '@/core/types/material'
import type { getChamberStats } from '@/buildings/chambers'
import { FLUIDS } from '@/data/fluids'
import { cellLimits, fuelGases, media } from '@/data/electrochem'
import { intakes } from '@/data/vessels'
import { liquidRules } from '@/data/phase'
import { EMERGENT_RULES } from '@/data/reactions'
import { liquidAmount, setLiquid } from '../chemistry/inventory'
import { hasIntake } from '@/buildings/guards'
import { getFluidTotal, getPressureTier } from './properties'

// A direct sender can debit only one fraction of its stream. Find that
// fraction for every component before writing even the first destination.
function transferBlend(
  src: Amounts,
  requested: number,
  room: (key: string) => number,
  credit?: (key: string, n: number) => void,
  loads = src,
) {
  const total = getFluidTotal(src)
  if (!(total > 0 && requested > 0)) return 0
  let moved = Math.min(total, requested)
  for (const k in loads) {
    const n = loads[k] ?? 0
    if (!(n > 0)) continue
    moved = Math.min(moved, (room(k) * total) / n)
    if (!(moved > 1e-6)) return 0
  }
  if (!credit) return moved
  const fraction = moved / total
  for (const k in src) {
    const n = src[k] ?? 0
    if (n > 0) credit(k, n * fraction)
  }
  return moved
}

export function fillCellFeed(
  b: Building<'cell'>,
  kind: FluidKind,
  src: Amounts,
  requested: number,
  preview = false,
) {
  const gas = kind === 'gas'
  if (b.cellMode === 'electrolysis' && gas) return 0
  const to = gas ? b.gasIn : b.electrolyte
  const allowed = gas ? fuelGases : media
  const space = gas ? 0 : cellLimits.liquid - getFluidTotal(to)
  return transferBlend(
    src,
    gas ? requested : Math.min(requested, space),
    (k) =>
      !allowed.includes(k) && (gas || !allowed.includes(feedCarrier(k)))
        ? 0
        : gas
          ? cellLimits.gas - (to[k] ?? 0)
          : space,
    preview
      ? undefined
      : (k, n) => {
          to[k] = (to[k] ?? 0) + n
        },
  )
}

type ChamberLimits = ReturnType<typeof getChamberStats>
const reagents = new Set(EMERGENT_RULES.flatMap((r) => Object.keys(r.liquidInputs ?? {})))

function chargeRoom(b: Chamber, limits: ChamberLimits, key: string, tier: string) {
  key = feedCarrier(key)
  const f = FLUIDS[key]
  if (!f) return 0
  // A gas can also be heated and returned unchanged. A liquid must be a
  // known reactant or have a phase transition within the heater's range.
  if (f.kind === 'gas')
    return tier === limits.spec.gasInTier
      ? b.legacy
        ? limits.gasInCap - (b.gasesIn[key] ?? 0)
        : Infinity
      : 0
  if (!reagents.has(key) && !(liquidRules.has(key) && f.boilC <= limits.spec.maxTemp)) return 0
  return limits.liquidInCap - chargeLevel(b, key)
}
function creditCharge(b: Chamber, key: string, n: number) {
  if (FLUIDS[key]?.kind === 'gas') b.gasesIn[key] = (b.gasesIn[key] ?? 0) + n
  else setLiquid(b, key, liquidAmount(b, key) + n)
}
function warmCharge(b: Chamber, n: number, temp: number) {
  if (n > 0 && temp > b.chamberTemp) b.chamberTemp += (temp - b.chamberTemp) * Math.min(0.08, n * 0.00012)
}

export function fillChamber(
  b: Chamber,
  limits: ChamberLimits,
  src: Amounts,
  kind: FluidKind,
  requested: number,
  tier: string,
  temp: number,
  preview = false,
) {
  if (b.type === 'furnace' && b.ducted && kind === 'gas') {
    if (tier !== limits.spec.gasInTier) return 0
    const buf = b.fireAir ?? {}
    const room = Math.max(0, limits.gasInCap - getFluidTotal(buf))
    const n = Math.min(room, requested, getFluidTotal(src))
    if (n > 0 && !preview) {
      const fraction = n / getFluidTotal(src)
      b.fireTemp = mixedTemperature(b.fireTemp ?? temp, buf, temp, src, fraction)
      for (const k in src) buf[k] = (buf[k] ?? 0) + (src[k] ?? 0) * fraction
      b.fireAir = buf
    }
    return n
  }
  if (kind === 'gas' && !b.legacy) {
    const exhaust = getFluidTotal(b.gasOutBuf)
    if (exhaust >= limits.gasOutBlock - 1e-6) return 0
    requested = Math.min(requested, limits.gasInCap + limits.gasOutBlock - exhaust - getFluidTotal(b.gasesIn))
  }
  const moved = transferBlend(
    src,
    requested,
    (k) => chargeRoom(b, limits, k, tier),
    preview ? undefined : (k, n) => creditCharge(b, k, n),
    kind === 'liquid' ? feedLoads(src) : src,
  )
  if (!preview && kind === 'gas') warmCharge(b, moved, temp)
  return moved
}

// A suction port can take a specific component. Only that component is
// removed from the connected inventory. Filters have already been applied.
export function drawCharge(
  b: Chamber,
  limits: ChamberLimits,
  src: Amounts,
  key: string,
  tier: string,
  temp: number,
  dt: number,
) {
  const gas = FLUIDS[key]?.kind === 'gas'
  const rate = gas
    ? limits.spec.gasRate
    : tier === 'high'
      ? limits.spec.pressureFeedRate
      : limits.spec.liquidRate
  const stock = src[key] ?? 0
  const n = Math.min(stock, chargeRoom(b, limits, key, tier), rate * dt)
  if (n <= 1e-8) return 0
  creditCharge(b, key, n)
  src[key] = stock - n
  if (gas) warmCharge(b, n, temp)
  return n
}

export function canCast(map: Amounts) {
  for (const k in map) if (map[k] && !liquidRules.has(k)) return false
  return true
}

// A pressure stage and a direct sender must agree about the same inlet.
export function intakeTier(b: IntakeMachine) {
  return 'expander' in b && b.expander ? 'high' : intakes[b.type].tier
}

export function deliveryTier(b: Building | null | undefined, bar: number) {
  if (!b || bar < 3) return 'low'
  return (hasIntake(b) ? intakeTier(b) : getPressureTier(b.type)) === 'high' ? 'high' : 'low'
}

export function directCapacity(b: IntakeMachine, fromDir: number, tier: string, kind: FluidKind) {
  const ports = intakes[b.type]
  const required = intakeTier(b)
  if (required !== 'both' && tier !== required) return 0
  if (ports.inlet === 'rear' && fromDir !== (b.dir + 2) % 4) return 0
  if (ports.inlet === 'sides' && fromDir === b.dir) return 0
  if (
    ports.inlet === 'unassigned' &&
    b.type === 'gas_sep' &&
    (fromDir === b.pureOutDir || fromDir === b.wasteOutDir)
  )
    return 0
  return kind === 'gas' ? ports.gasSL : ports.liquidL
}
