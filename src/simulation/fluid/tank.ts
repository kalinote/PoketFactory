import { beginThermalStep, reactorCapacity, reservedGas, applyProcessHeat } from '../thermal/process'
import { refreshTankLimits } from '@/buildings/tanks'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, P_ATM_BAR } from '@/data/balance'
import { WATER_HEAT_PER_L } from '@/data/reactions'
import { FLUIDS } from '@/data/fluids'
import { tryRemeltComposedSolids } from '@/simulation/chemistry/remelt'
import { coolAndEmitEnvHeat } from '@/simulation/environment/temperature'
import {
  getFluidMatterState,
  getFluidPhasePoints,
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
  const hasFluid = exchangePhases(b, stats, dt, report.capacity)
  tryRemeltComposedSolids(b, b.fluids, b.temp, dt)
  measurePressure(b, stats, hasSolids)
  stepTankReaction(b, dt, stats.speedMult, hasFluid)
  sendTankSolids(game, x, y, b, stats)
  updateGasMixture(b, stats, dt)
  measurePressure(b, stats, hasSolids)
}

// 泄压、汽化和冷凝发生在反应物投入之前。沿用 v1 的水与蒸汽换算系数。
function exchangePhases(b: Tank, { capL, maxBar }: TankStats, dt: number, capacity: number) {
  const fMap = b.fluids
  let liqL = getLiquidTotal(fMap)
  let gasSL = getGasTotal(fMap)
  const headspaceL = Math.max(80, capL - liqL)
  const tK = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15)

  // A. Open-lid pressure relief (泄压): vents ONLY gas down to atmospheric pressure (0 bar gauge / 1.0 bar abs), never releases liquids or solids!
  const atmGasSL = headspaceL * (298.15 / tK) * P_ATM_BAR
  b.ventingNow = false
  if (b.ventOpen && gasSL > atmGasSL + 0.05) {
    const excessSL = gasSL - atmGasSL
    const ventSL = Math.min(excessSL, Math.max(450, excessSL * 1.8) * dt)
    const frac = Math.min(1, ventSL / gasSL)
    for (const [k, amount] of Object.entries(fMap)) {
      if (FLUIDS[k] && FLUIDS[k].kind === 'gas') {
        const left = amount - amount * frac
        if (left < 0.005) delete fMap[k]
        else fMap[k] = left
      }
    }
    gasSL = getGasTotal(fMap)
    b.ventingNow = true
  }

  // B. Multi-phase smooth boiling & condensation inside tank (zero mass loss)
  const gasGaugePre = gasSL > 0.05 ? Math.max(0, (gasSL / headspaceL) * (tK / 298.15) - P_ATM_BAR) : 0
  const waterBoilC = getFluidPhasePoints('water', gasGaugePre).boilC
  b.boilingNow = false
  if ((fMap.water || 0) > 0.002 && b.temp >= waterBoilC + 0.5) {
    const headFrac = Math.max(0.1, 1 - liqL / capL)
    const gasCap = Math.max(120, capL * (maxBar + 1) * headFrac)
    const roomSL = Math.max(0, gasCap - gasSL)
    if (roomSL > 0.5) {
      const superheat = Math.min(2.4, Math.max(0.45, (b.temp - waterBoilC) / 180))
      const boilL = Math.min(
        fMap.water ?? 0,
        0.42 * superheat * dt,
        roomSL / 1358.7,
        ((b.temp - waterBoilC) * capacity) / WATER_HEAT_PER_L,
      )
      if (boilL > 1e-5) {
        fMap.water = Math.max(0, (fMap.water ?? 0) - boilL)
        if (fMap.water < 0.005) delete fMap.water
        fMap.steam = (fMap.steam || 0) + boilL * 1358.7
        applyProcessHeat(b, -boilL * WATER_HEAT_PER_L, dt)
        b.boilingNow = true
        if (!b.activeRuleId) b.lastRuleId = 'water_vaporization'
        liqL = getLiquidTotal(fMap)
        gasSL = getGasTotal(fMap)
      }
    }
  } else if ((fMap.steam || 0) > 0.5 && b.temp <= waterBoilC - 3.5) {
    const roomL = Math.max(0, capL - liqL)
    const condSL = Math.min(
      fMap.steam ?? 0,
      Math.max(120, (fMap.steam ?? 0) * 0.45) * dt,
      roomL / 0.000736,
      ((waterBoilC - b.temp) * capacity) / WATER_HEAT_PER_L / 0.000736,
    )
    if (condSL > 0.05) {
      fMap.steam = Math.max(0, (fMap.steam ?? 0) - condSL)
      if (fMap.steam < 0.005) delete fMap.steam
      fMap.water = (fMap.water || 0) + condSL * 0.000736
      applyProcessHeat(b, condSL * 0.000736 * WATER_HEAT_PER_L, dt)
      liqL = getLiquidTotal(fMap)
      gasSL = getGasTotal(fMap)
    }
  }

  return gasSL > 1 || liqL > 0.01
}

function updateGasMixture(b: Tank, stats: TankStats, dt: number) {
  const fMap = b.fluids
  const gasSpeciesCnt = Object.entries(fMap).filter(
    ([k, v]) =>
      v > 0.05 &&
      FLUIDS[k] &&
      FLUIDS[k].kind === 'gas' &&
      getFluidMatterState(k, b.temp ?? AMBIENT_TEMP, b.pressure || 0).id !== 'liquid',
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
  const hsL = Math.max(80, capL - liqL)
  const tK = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15)
  const gasGauge = gasSL > 0.05 ? Math.max(0, (gasSL / hsL) * (tK / 298.15) - P_ATM_BAR) : 0
  const liqGauge = liqL > 0.01 ? (liqL / capL) * 2.2 : 0
  b.gasPress = +Math.min(maxBar, gasGauge).toFixed(2)
  b.liqHead = +liqGauge.toFixed(2)
  b.pressure = +Math.min(maxBar, gasGauge + liqGauge).toFixed(2)
  if (liqL < 0.005 && gasSL < 0.005 && !hasSolidsTank) {
    b.fluids = {}
    b.volL = 0
    b.fluidType = null
    b.gasPress = 0
    b.liqHead = 0
    b.pressure = 0
    b.gasMix = 0
  }
}
