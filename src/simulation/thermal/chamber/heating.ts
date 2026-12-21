import { isContainer } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { requiredAt } from '@/core/collections'
import { FUEL_SPECS, SMELTER_MAX_TEMP_C } from '@/data/balance'
import { POWER_DEMAND } from '@/data/buildings'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { addEnvHeat, coolAndEmitEnvHeat, getEnvTemp } from '@/simulation/environment/temperature'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { getBuildingAt } from '@/world/grid'

import type { ChamberStep, GasOutlets } from './context'

export function applyHeating(
  { game, b, dt, cStats, chamberTiles, pFactor, isFurnace, targetT, x, y }: ChamberStep,
  { openGasPushPorts }: GasOutlets,
) {
  // 3. Thermal dynamics & real chamber pressure via Ideal Gas Law
  let heatCap = 320 + cStats.extCount * 110
  for (const s of b.solids) {
    const dDef = ITEMS[s.type]
    if (dDef) heatCap += dDef.massG * (dDef.cp || 0.5) * 0.22
  }
  heatCap += (b.waterInL || 0) * 1000 * (FLUIDS.water.cp || 4.184) * 0.15

  let heating = false
  if (isFurnace) {
    if (!Array.isArray(b.fuelBuf)) b.fuelBuf = []
    const hasFuelPort = chamberTiles.some(
      (ct) =>
        typeof ct.obj.fuelInDir === 'number' &&
        ct.obj.fuelInDir >= 0 &&
        !isPortClosed(ct.obj, ct.obj.fuelInDir),
    )
    // Continuous firebox combustion: strictly burns isolated fuelBuf when fuelInDir is set (never reacts with chamber steam/ores!)
    if ((b.burnTimer || 0) <= 0.05 && b.burnEnabled !== false && b.chamberTemp < 979) {
      const fIdx = b.fuelBuf.findIndex((s) => !!FUEL_SPECS[s.type])
      if (fIdx >= 0) {
        const fItem = requiredAt(b.fuelBuf.splice(fIdx, 1), 0)
        const fSpec = FUEL_SPECS[fItem.type] || FUEL_SPECS.coal
        b.activeFuelId = fSpec.id
        b.burnTimer = (b.burnTimer || 0) + fSpec.burnTime
      } else if (!hasFuelPort) {
        const coalIdx = b.solids.findIndex((s) => !!FUEL_SPECS[s.type])
        if (coalIdx >= 0) {
          const fItem = requiredAt(b.solids.splice(coalIdx, 1), 0)
          const fSpec = FUEL_SPECS[fItem.type] || FUEL_SPECS.coal
          b.activeFuelId = fSpec.id
          b.burnTimer = (b.burnTimer || 0) + fSpec.burnTime
        }
      }
    }
    if ((b.burnTimer || 0) > 0) {
      const fSpec = FUEL_SPECS[b.activeFuelId ?? 'coal'] || FUEL_SPECS.coal
      const damper = b.chamberTemp >= 975 ? Math.max(0.18, (982 - b.chamberTemp) / 7) : 1.0
      const burnStep = Math.min(b.burnTimer, dt * damper)
      b.burnTimer = Math.max(0, b.burnTimer - burnStep)
      const dT = ((fSpec.heatPower * 3200) / Math.max(250, heatCap)) * burnStep
      b.chamberTemp = Math.min(980, b.chamberTemp + dT)
      heating = true
      // When dedicated fuel port is used, firebox flue exhaust stays isolated from the reaction chamber!
      if (!hasFuelPort && fSpec.co2PerUnit > 0) {
        const hasFlue = openGasPushPorts.some(({ gx, gy, filter }) => {
          const gNb = getBuildingAt(game, gx, gy)
          return (!filter.length || filter.includes('co2')) && (isContainer(gNb) || gNb?.type === 'vent')
        })
        if (hasFlue) {
          b.gasOutBuf.co2 = (b.gasOutBuf.co2 || 0) + (fSpec.co2PerUnit / fSpec.burnTime) * burnStep
          b.gasOutTemp = Math.max(450, b.chamberTemp)
        }
      }
    }
  } else if (!isFurnace) {
    const envT = getEnvTemp(game, x, y)
    const rawSetT = targetT >= 9000 ? SMELTER_MAX_TEMP_C : Math.min(SMELTER_MAX_TEMP_C, Math.max(0, targetT))
    const effTargetT = rawSetT <= 0 ? 0 : envT + (rawSetT - envT) * pFactor
    b.effectiveTargetTempC = Math.round(effTargetT)
    if (rawSetT > 0 && pFactor > 0) {
      if (b.chamberTemp < effTargetT) {
        const boost = rawSetT >= 1300 ? 2.6 : 1.0
        const dT = (((POWER_DEMAND.smelter ?? 0) * 3200 * boost * pFactor) / Math.max(250, heatCap)) * dt
        b.chamberTemp = Math.min(effTargetT, b.chamberTemp + dT)
        heating = true
      } else if (b.chamberTemp > effTargetT) {
        // Active thermostat heat rejection when exothermic reactions push chamber above effective setpoint
        const overT = b.chamberTemp - effTargetT
        const regDrop = Math.min(overT, overT * 2.4 * pFactor * dt)
        b.chamberTemp -= regDrop
        addEnvHeat(game, x, y, regDrop * 0.25)
      }
    }
  }
  const effHeatCap = Math.max(250, heatCap)
  const chamberCoolRate = (0.024 * cStats.coolMult * 320) / effHeatCap
  b.chamberTemp = coolAndEmitEnvHeat(
    game,
    x,
    y,
    b.chamberTemp,
    dt,
    chamberCoolRate,
    0.45 * (effHeatCap / 320),
  )

  let inFlightGasSL = 0
  if (b.activeRuleId) {
    const actRule = CHEMICAL_REACTIONS[b.activeRuleId]
    if (actRule && actRule.gasInputs) {
      const remFrac = Math.max(0, 1 - Math.min(1, b.progress || 0))
      for (const amt of Object.values(actRule.gasInputs)) inFlightGasSL += amt * remFrac
    }
  }
  const totChamberGasSL = getFluidTotal(b.gasesIn) + getFluidTotal(b.gasOutBuf) + inFlightGasSL
  const tChamberK = Math.max(50, b.chamberTemp + 273.15)
  const pChamberAbs = (totChamberGasSL / cStats.geoVolL) * (tChamberK / 298.15)
  b.chamberPress =
    totChamberGasSL > 1 ? +Math.min(cStats.maxBar, Math.max(0, pChamberAbs - 1.0)).toFixed(2) : 0

  return { heating, effHeatCap }
}
