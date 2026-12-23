import { gasPressure } from '../thermal/physics'
import { retainedVolume } from '@/simulation/fluid/solids'
import { hydraulic } from './liquids'
import { vessels, type VesselSpec } from '@/data/vessels'
import { beginThermalStep, reactorCapacity, reservedGas } from '../thermal/process'
import { refreshTankLimits } from '@/buildings/tanks'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, P_ATM_BAR } from '@/data/balance'
import { emitGas, sampleAir } from '../environment/air'
import { contact, gasInventory } from '../chemistry/kinetics'
import { exchangePhases } from './phaseChange'
import { FLUIDS } from '@/data/fluids'
import { tryRemeltComposedSolids } from '@/simulation/chemistry/remelt'
import { coolAndEmitEnvHeat } from '@/simulation/environment/temperature'
import { getGasTotal, getLiquidTotal, syncLegacyFluidFields } from '@/simulation/fluid/properties'

import type { TankStats } from '@/buildings/tanks'
import type { Tank } from '@/core/types/building'
import { sendTankSolids } from './tankOutputs'
import { startReaction, stepTankReaction } from './tankReactions'

export function updateTankPressure(game: GameState, x: number, y: number, b: Tank, dt: number) {
  const spec = vessels[b.type]
  const stats = refreshTankLimits(game, x, y, b)
  const report = beginThermalStep(b, reactorCapacity(b, stats.extCount))
  const initial = b.temp
  b.temp = coolAndEmitEnvHeat(
    game,
    x,
    y,
    b.temp,
    dt,
    (spec.cooling * stats.coolMult * spec.wallCapacity) / report.capacity,
    spec.coupling,
  )
  if (dt > 0) report.environment = (b.temp - initial) / dt
  vent(game, x, y, b, stats, dt)
  stepReservoir(b, dt, spec, stats, report.capacity)
  sendTankSolids(game, x, y, b, stats)
}

// Sealed-cell process. External venting, environment and port actions
// belong to the enclosing building, never to a confined inventory.
type Conditions = Pick<TankStats, 'capL' | 'maxBar' | 'mixMult' | 'speedMult'>
export function stepReservoir(
  b: Tank,
  dt: number,
  spec: VesselSpec,
  stats: Conditions = {
    capL: spec.capacityL,
    maxBar: spec.maxBar,
    mixMult: 1,
    speedMult: 1,
  },
  capacity = beginThermalStep(b, reactorCapacity(b, 0)).capacity,
) {
  b._capL = stats.capL
  b._maxBar = stats.maxBar
  const hasSolids = b.solids.length > 0 || b.outputQueue.length > 0
  measurePressure(b, stats, hasSolids, spec)
  if (dt <= 0 || (!hasSolids && !b.activeRuleId && !b.frozen && !b.volL)) return
  const area = Math.min(4, stats.mixMult * spec.contactArea)
  const exposure = contact(b, gasInventory(b), area, b.lastGasFlow ?? 0)
  // Reserve a complete, already viable charge before a trace of vapour
  // can steal the last drop. Only mobile, unreserved material evaporates.
  if (getGasTotal(b.fluids) > 0 && getLiquidTotal(b.fluids) > 0) startReaction(b, spec.outputSlots)
  exchangePhases(b, dt, capacity, exposure, spec)
  if (hasSolids) tryRemeltComposedSolids(b, b.fluids, b.temp, dt)
  measurePressure(b, stats, hasSolids, spec)
  contact(b, gasInventory(b), area, b.lastGasFlow ?? 0)
  stepTankReaction(b, dt, stats.speedMult, b.volL > 0.01, spec)
  updateGasMixture(b, stats, dt)
  measurePressure(b, stats, hasSolids, spec)
}

function vent(game: GameState, x: number, y: number, b: Tank, { capL }: TankStats, dt: number) {
  const fMap = b.fluids
  const liqL = getLiquidTotal(fMap)
  const gasSL = getGasTotal(fMap)
  const headspaceL = Math.max(vessels[b.type].minHeadspaceL, capL - liqL - retainedVolume(b.frozen))
  const tK = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15)

  // Only gas leaves an open lid, against the absolute pressure of the local parcel.
  const atmGasSL = (headspaceL * (298.15 / tK) * sampleAir(game, x, y).pressure) / P_ATM_BAR
  b.ventingNow = false
  if (b.ventOpen && gasSL > atmGasSL + 0.05) {
    const excessSL = gasSL - atmGasSL
    const ventSL = emitGas(game, x, y, fMap, Math.min(excessSL, Math.max(450, excessSL * 1.8) * dt), b.temp)
    if (!ventSL) return
    const frac = Math.min(1, ventSL / gasSL)
    for (const [k, amount] of Object.entries(fMap)) {
      if (FLUIDS[k] && FLUIDS[k].kind === 'gas') {
        const left = amount - amount * frac
        if (left <= 0) delete fMap[k]
        else fMap[k] = left
      }
    }
    b.ventingNow = true
  }
}

function updateGasMixture(b: Tank, stats: Conditions, dt: number) {
  const gasSpeciesCnt = Object.entries(b.fluids).filter(
    ([k, v]) => v > 0.05 && FLUIDS[k]?.kind === 'gas',
  ).length
  if (gasSpeciesCnt >= 2) {
    b.gasMix = Math.min(1, (b.gasMix || 0) + 0.04 * stats.mixMult * dt)
  } else {
    b.gasMix = 0
  }
}

function measurePressure(b: Tank, { capL, maxBar }: Conditions, hasSolidsTank: boolean, spec: VesselSpec) {
  const fMap = b.fluids
  syncLegacyFluidFields(b)
  const liqL = getLiquidTotal(fMap)
  const gasSL = getGasTotal(fMap) + reservedGas(b)
  const hsL = Math.max(spec.minHeadspaceL, capL - liqL - retainedVolume(b.frozen))
  const tK = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15)
  const gasGauge = gasSL > 0.05 ? Math.max(0, gasPressure(gasSL, hsL, tK - 273.15) - P_ATM_BAR) : 0
  const liqGauge = liqL > 0.01 ? (liqL / capL) * 2.2 * hydraulic(fMap).density : 0
  b.gasPress = +Math.min(maxBar, gasGauge).toFixed(2)
  b.liqHead = +liqGauge.toFixed(2)
  b.pressure = +Math.min(maxBar, gasGauge + liqGauge).toFixed(2)
  if (!liqL && !gasSL && !hasSolidsTank) {
    b.fluids = {}
    b.volL = 0
    b.fluidType = null
    b.gasPress = 0
    b.liqHead = 0
    b.pressure = 0
    b.gasMix = 0
  }
}
