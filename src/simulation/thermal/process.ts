import { retainedHeat } from '@/simulation/fluid/solids'
import { liquidInventory } from '../chemistry/inventory'
import { mixtureCapacity } from './physics'
import { chambers, vessels } from '@/data/vessels'
import { isChamber } from '@/buildings/guards'
import type { Building, Chamber, Container, Conduit, Tank, ThermalReport } from '@/core/types/building'
import { SMELT_TIME } from '@/data/balance'
import { PHASE_PAIRS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { CHEMICAL_REACTIONS, type Reaction } from '@/data/reactions'
import { getFluidPhasePoints, getFluidTotal } from '@/simulation/fluid/properties'

type Reactor = Chamber | Tank

export function solidCapacity(key: string) {
  const item = ITEMS[key]
  return item ? item.massG * (item.cp || 0.5) * 0.22 : 0
}

// Retained condensate and solids remain in thermal contact with the pipe wall.
export function pipeCapacity(b: Container) {
  const cap = mixtureCapacity(b.fluids) + retainedHeat(b.frozen) + mixtureCapacity(b.held)
  const wall =
    b.held || b.frozen || PHASE_PAIRS.some(({ liquid, gas }) => b.fluids[liquid] || b.fluids[gas])
      ? 960
      : vessels[b.type].wallCapacity
  return Math.max(wall, Math.min(1200, cap * 1.2))
}

// The batch was debited on ignition. Its remaining charge still stores heat.
export function reactorCapacity(b: Reactor, extensions: number) {
  const base = isChamber(b)
    ? chambers[b.type].wallCapacity + extensions * chambers[b.type].extraWall
    : vessels[b.type].wallCapacity
  let cap = base
  for (const item of b.solids) cap += solidCapacity(item.type)
  for (const item of b.outputQueue) cap += solidCapacity(item.type)
  if (isChamber(b)) {
    cap += solidCapacity('coal') * (b.gasifyCoalRem ?? 0)
    for (const [key, n] of Object.entries(b.surfaceStock ?? {})) cap += solidCapacity(key) * n
    cap += mixtureCapacity(liquidInventory(b))
    cap += mixtureCapacity(b.gasesIn) + mixtureCapacity(b.gasOutBuf) + mixtureCapacity(b.liqOutBuf)
  } else {
    cap += mixtureCapacity(b.fluids) + retainedHeat(b.frozen)
  }
  const rule = b.activeRuleId && CHEMICAL_REACTIONS[b.activeRuleId]
  if (rule) {
    // Solid products stay in the reactor until the batch is complete.
    for (const [key, count] of Object.entries(rule.solidInputs ?? {})) cap += solidCapacity(key) * count
    cap += (1 - b.progress) * (mixtureCapacity(rule.gasInputs) + mixtureCapacity(rule.liquidInputs))
  }
  // Large tanks can hold thousands of litres. Compress the scale while
  // preserving the effect of every additional unit of cargo.
  return isChamber(b) ? cap : base + 200 * Math.log1p((cap - base) / 200)
}

export function reservedGas(b: Reactor) {
  const rule = b.activeRuleId && CHEMICAL_REACTIONS[b.activeRuleId]
  return rule && rule.gasInputs ? getFluidTotal(rule.gasInputs) * (1 - b.progress) : 0
}

// All rates below are contributions to the vessel temperature in °C/s.
export function beginThermalStep(
  b: Reactor | Conduit | Building<'coal_gen' | 'cell'>,
  capacity: number,
): ThermalReport {
  b.thermal = {
    capacity,
    heating: 0,
    reaction: 0,
    phase: 0,
    environment: 0,
    incoming: 0,
    outgoing: 0,
    from: -1,
    to: -1,
    limit: null,
    threshold: 0,
  }
  return b.thermal
}

export function applyProcessHeat(
  b: Reactor,
  q: number,
  dt: number,
  source: 'reaction' | 'phase' = 'reaction',
) {
  const report = b.thermal ?? beginThermalStep(b, reactorCapacity(b, 0))
  const before = isChamber(b) ? b.chamberTemp : b.temp
  const after = Math.max(-40, Math.min(3200, before + q / report.capacity))
  if (isChamber(b)) b.chamberTemp = after
  else b.temp = after
  if (dt > 0) report[source] += (after - before) / dt
}

export function activationTemperature(rule: Reaction, pressure: number, reduction?: number) {
  if (rule.useMeltPoint) return getFluidPhasePoints(rule.useMeltPoint, pressure).meltC
  if (rule.useBoilPoint) return getFluidPhasePoints(rule.useBoilPoint, pressure).boilC
  const t = rule.minTempC ?? 0
  return rule.catalytic ? Math.max(0, t - (reduction ?? 0)) : t
}

// All spaces apply the same ignition tolerance and pressure reference.
// A rule without a pressure requirement can also react at partial vacuum.
export function ignitionConditions(rule: Reaction, temp: number, pressure: number, reduction?: number) {
  const minTemp = activationTemperature(rule, pressure, reduction)
  const cold = temp + 0.5 < minTemp
  const low = rule.minPressBar !== undefined && pressure + 0.05 < rule.minPressBar
  return { minTemp, cold, low }
}

// Called only after material checks. A later viable route takes precedence
// over this diagnostic if more than one rule matches the inventory.
export function canIgnite(b: Reactor, rule: Reaction, reduction?: number) {
  const pressure = isChamber(b) ? b.chamberPress : b.pressure
  const temp = isChamber(b) ? b.chamberTemp : b.temp
  const { minTemp, cold, low } = ignitionConditions(rule, temp, pressure, reduction)
  if (!cold && !low) return true
  if (b.thermal && !b.thermal.limit) {
    b.thermal.limit = cold ? 'cold' : 'pressure'
    b.thermal.threshold = cold ? minTemp : (rule.minPressBar ?? 0)
    b.thermal.candidate = rule.id
  }
  return false
}

// Keep a narrow operating band below ignition so normal per-tick cooling
// does not lock a thermostat at its set point. Never spend unavailable heat.
export function advanceBatch(
  b: Reactor,
  rule: Reaction,
  dt: number,
  speed: number,
  reduction?: number,
  outputRoom = 1,
) {
  const report = b.thermal ?? beginThermalStep(b, reactorCapacity(b, 0))
  const pressure = isChamber(b) ? b.chamberPress : b.pressure
  const temp = isChamber(b) ? b.chamberTemp : b.temp
  const ignition = activationTemperature(rule, pressure, reduction)
  const floor = ignition - (rule.isPhysical ? 0.5 : 3)
  report.limit = null
  report.candidate = undefined
  if (rule.minPressBar && pressure + 0.05 < rule.minPressBar) {
    report.limit = 'pressure'
    report.threshold = rule.minPressBar
    return 0
  }
  report.threshold = ignition
  if (temp <= floor + 1e-7) {
    report.limit = 'cold'
    return 0
  }
  if (speed <= 0) {
    report.limit = rule.equilibrium && (report.drive ?? 0) <= 0 ? 'equilibrium' : 'contact'
    return 0
  }
  const previous = Math.max(0, Math.min(1, b.progress))
  const normal = (dt * speed) / (rule.duration || SMELT_TIME)
  const heat = rule.heatPerBatch ?? 0
  let allowed = normal
  if (heat < 0) {
    const headroom = temp - floor
    const fullSpeedMargin = 10
    const factor = Math.min(1, Math.max(0.2, headroom / fullSpeedMargin))
    allowed = Math.min(normal * factor, (headroom * report.capacity) / -heat)
    if (allowed < normal) {
      report.limit = 'slow'
      report.threshold = Math.ceil(floor + Math.max(fullSpeedMargin, (-heat * normal) / report.capacity))
    }
  }
  if (outputRoom < Math.min(1 - previous, allowed)) report.limit = 'output'
  const next = Math.min(1, previous + Math.max(0, Math.min(allowed, outputRoom)))
  b.progress = next
  const delta = next - previous
  if (delta > 0 && heat) applyProcessHeat(b, heat * delta, dt, rule.isPhysical ? 'phase' : 'reaction')
  if (next >= 1) report.limit = null
  return delta
}

export function thermalStatus(b: Reactor) {
  switch (b.thermal?.limit) {
    case 'equilibrium':
      return b.thermal.drive === 0 ? '达到平衡' : '反应方向受限 · 移走产物或调温'
    case 'contact':
      return '缺少介质或接触面'
    case 'cold':
      return b.activeRuleId ? '失温暂停' : '等待升温'
    case 'slow':
      return '供热不足 · 减速'
    case 'pressure':
      return b.activeRuleId ? '失压暂停' : '等待增压'
    case 'output':
      return '产物出口堵塞'
    default:
      return ''
  }
}
