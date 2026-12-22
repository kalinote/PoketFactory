import { beginThermalStep, reactorCapacity, reservedGas } from '../thermal/process'
import { refreshTankLimits } from '@/buildings/tanks'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, P_ATM_BAR } from '@/data/balance'
import { emitGas } from '../environment/media'
import { contact, gasInventory } from '../chemistry/kinetics'
import { exchangePhases } from './phaseChange'
import { FLUIDS } from '@/data/fluids'
import { tryRemeltComposedSolids } from '@/simulation/chemistry/remelt'
import { coolAndEmitEnvHeat } from '@/simulation/environment/temperature'
import {
  getFluidTotal,
  getGasTotal,
  getLiquidTotal,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'

import type { TankStats } from '@/buildings/tanks'
import type { Tank } from '@/core/types/building'
import { sendTankSolids } from './tankOutputs'
import { stepTankReaction } from './tankReactions'

export function updateTankPressure(game: GameState, x: number, y: number, b: Tank, dt: number) {
  const hasSolids = b.solids.length > 0 || b.outputQueue.length > 0
  const stats = refreshTankLimits(game, x, y, b)
  const report = beginThermalStep(b, reactorCapacity(b, stats.extCount))
  const initial = b.temp
  b.temp = coolAndEmitEnvHeat(game, x, y, b.temp, dt, (0.015 * stats.coolMult * 300) / report.capacity, 0.25)
  if (dt > 0) report.environment = (b.temp - initial) / dt
  vent(game, x, y, b, stats, dt)
  measurePressure(b, stats, hasSolids)
  const area = Math.min(4, stats.mixMult)
  const exposure = contact(b, gasInventory(b), area, b.lastGasFlow ?? 0)
  exchangePhases(b, dt, report.capacity, exposure)
  tryRemeltComposedSolids(b, b.fluids, b.temp, dt)
  measurePressure(b, stats, hasSolids)
  contact(b, gasInventory(b), area, b.lastGasFlow ?? 0)
  stepTankReaction(b, dt, stats.speedMult, b.volL > 0.01)
  sendTankSolids(game, x, y, b, stats)
  updateGasMixture(b, stats, dt)
  measurePressure(b, stats, hasSolids)
}

function vent(game: GameState, x: number, y: number, b: Tank, { capL }: TankStats, dt: number) {
  const fMap = b.fluids
  const liqL = getLiquidTotal(fMap)
  const gasSL = getGasTotal(fMap)
  const headspaceL = Math.max(80, capL - liqL - getFluidTotal(b.frozen ?? {}))
  const tK = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15)

  // A. Open-lid pressure relief (泄压): vents ONLY gas down to atmospheric pressure (0 bar gauge / 1.0 bar abs), never releases liquids or solids!
  const atmGasSL = headspaceL * (298.15 / tK) * P_ATM_BAR
  b.ventingNow = false
  if (b.ventOpen && gasSL > atmGasSL + 0.05) {
    const excessSL = gasSL - atmGasSL
    const ventSL = Math.min(excessSL, Math.max(450, excessSL * 1.8) * dt)
    emitGas(game, x, y, fMap, ventSL, b.temp)
    const frac = Math.min(1, ventSL / gasSL)
    for (const [k, amount] of Object.entries(fMap)) {
      if (FLUIDS[k] && FLUIDS[k].kind === 'gas') {
        const left = amount - amount * frac
        if (left < 1e-8) delete fMap[k]
        else fMap[k] = left
      }
    }
    b.ventingNow = true
  }
}

function updateGasMixture(b: Tank, stats: TankStats, dt: number) {
  const gasSpeciesCnt = Object.entries(b.fluids).filter(
    ([k, v]) => v > 0.05 && FLUIDS[k]?.kind === 'gas',
  ).length
  if (gasSpeciesCnt >= 2) {
    b.gasMix = Math.min(1, (b.gasMix || 0) + 0.04 * stats.mixMult * dt)
  } else {
    b.gasMix = 0
  }
}

function measurePressure(b: Tank, { capL, maxBar }: TankStats, hasSolidsTank: boolean) {
  const fMap = b.fluids
  syncLegacyFluidFields(b)
  const liqL = getLiquidTotal(fMap)
  const gasSL = getGasTotal(fMap) + reservedGas(b)
  const hsL = Math.max(80, capL - liqL - getFluidTotal(b.frozen ?? {}))
  const tK = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15)
  const gasGauge = gasSL > 0.05 ? Math.max(0, (gasSL / hsL) * (tK / 298.15) - P_ATM_BAR) : 0
  const liqGauge = liqL > 0.01 ? (liqL / capL) * 2.2 : 0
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
