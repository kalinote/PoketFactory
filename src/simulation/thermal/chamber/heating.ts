import { isContainer } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { fireboxes } from '@/data/components'
import { draftFirebox, purgeDuct } from '../../environment/firebox'
import { fuelFor } from '../../chemistry/combustion'
import { POWER_DEMAND } from '@/data/buildings'
import { beginThermalStep, reactorCapacity, reservedGas } from '../process'
import { emitGas } from '../../environment/media'
import { addEnvHeat, coolAndEmitEnvHeat, getEnvTemp } from '@/simulation/environment/temperature'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { getBuildingAt, isHub } from '@/world/grid'

import type { ChamberStep, GasOutlets } from './context'

export function applyHeating(
  { game, b, dt, cStats, chamberTiles, pFactor, isFurnace, targetT, x, y }: ChamberStep,
  { openGasPushPorts }: GasOutlets,
) {
  // 3. Thermal dynamics & real chamber pressure via Ideal Gas Law
  const heatCap = reactorCapacity(b, cStats.extCount)
  const report = beginThermalStep(b, heatCap)
  const initial = b.chamberTemp
  let heating = false
  if (isFurnace && b.type === 'furnace') {
    purgeDuct(game, x, y, b)
    if (!Array.isArray(b.fuelBuf)) b.fuelBuf = []
    const hasFuelPort = chamberTiles.some(
      (ct) =>
        typeof ct.obj.fuelInDir === 'number' &&
        ct.obj.fuelInDir >= 0 &&
        !isPortClosed(ct.obj, ct.obj.fuelInDir),
    )
    const box = fireboxes.furnace
    // The dedicated firebox stays isolated. Only a chamber with no fuel
    // inlet may draw a compatible solid from its shared bed.
    if (b.burnTimer <= 1e-9 && b.burnEnabled !== false && b.chamberTemp < box.ceilingC - 1) {
      const stock = b.fuelBuf.length || hasFuelPort ? b.fuelBuf : b.solids
      const index = stock.findIndex((s) => fuelFor(s.type))
      const key = stock[index]?.type
      const fresh = fuelFor(key)
      if (fresh && key) {
        stock.splice(index, 1)
        b.activeFuelId = key
        b.burnTimer = fresh.burnTime / box.airflow
      }
    }
    const fuel = fuelFor(b.activeFuelId)
    if (fuel && b.burnTimer > 0 && dt > 0) {
      const damper = Math.min(1, Math.max(0.18, (box.ceilingC + 2 - b.chamberTemp) / 7))
      const burn = draftFirebox(
        game,
        x,
        y,
        b,
        fuel,
        box.airflow,
        dt * damper,
        Math.max(box.flueC, box.ceilingC, b.chamberTemp),
        hasFuelPort || b.ducted
          ? undefined
          : {
              room: cStats.gasOutBlock - getFluidTotal(b.gasOutBuf),
              shared:
                !b.legacy &&
                openGasPushPorts.some(({ gx, gy }) => getBuildingAt(game, gx, gy) || isHub(game, gx, gy)),
              accepts: (key) =>
                !!b.legacy &&
                openGasPushPorts.some(({ gx, gy, filter }) => {
                  const nb = getBuildingAt(game, gx, gy)
                  return (!filter.length || filter.includes(key)) && (isContainer(nb) || nb?.type === 'vent')
                }),
            },
      )
      b.burnTimer = burn.remaining
      if (b.burnTimer < 1e-9) b.activeFuelId = null
      const dT = (burn.energy * box.heatPerKJ) / Math.max(250, heatCap)
      b.chamberTemp = Math.min(Math.max(box.ceilingC, b.chamberTemp), b.chamberTemp + dT)
      heating = burn.seconds > 0
      const temp = Math.max(box.flueC, b.chamberTemp)
      const products: Record<string, number> = {}
      for (const [key, amount] of Object.entries(burn.gases)) products[key] = amount / dt
      const collected = getFluidTotal(burn.trapped) > 0
      for (const [key, amount] of Object.entries(burn.trapped)) {
        b.gasOutBuf[key] = (b.gasOutBuf[key] ?? 0) + amount
        b.gasOutTemp = temp
      }
      emitGas(game, x, y, burn.exhaust, getFluidTotal(burn.exhaust), temp)
      report.flue = {
        products,
        co2: products.co2 ?? 0,
        collected,
        oxygenSLs: burn.oxygen / dt,
        supply: burn.supply,
        ducted: burn.ducted,
        blocked: burn.blocked,
      }
    }
  } else if (!isFurnace) {
    const envT = getEnvTemp(game, x, y)
    const rawSetT =
      targetT >= 9000 ? cStats.spec.maxTemp : Math.min(cStats.spec.maxTemp, Math.max(0, targetT))
    const effTargetT = rawSetT <= 0 ? 0 : envT + (rawSetT - envT) * pFactor
    b.effectiveTargetTempC = Math.round(effTargetT)
    if (rawSetT > 0 && pFactor > 0) {
      if (b.chamberTemp < effTargetT) {
        const boost = rawSetT >= 1300 ? 2.6 : 1.0
        const dT = (((POWER_DEMAND[b.type] ?? 0) * 3200 * boost * pFactor) / Math.max(250, heatCap)) * dt
        b.chamberTemp = Math.min(effTargetT, b.chamberTemp + dT)
        heating = true
      } else if (b.chamberTemp > effTargetT) {
        // Active thermostat heat rejection when exothermic reactions push chamber above effective setpoint
        const overT = b.chamberTemp - effTargetT
        const regDrop = Math.min(overT, overT * 2.4 * pFactor * dt)
        if (dt > 0) report.rejected = regDrop / dt
        b.chamberTemp -= regDrop
        addEnvHeat(game, x, y, regDrop * 0.25)
      }
    }
  }
  const effHeatCap = heatCap
  const heated = b.chamberTemp
  if (dt > 0) report.heating = (heated - initial) / dt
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

  if (dt > 0) report.environment = (b.chamberTemp - heated) / dt
  const inFlightGasSL = reservedGas(b)
  const totChamberGasSL = getFluidTotal(b.gasesIn) + getFluidTotal(b.gasOutBuf) + inFlightGasSL
  const tChamberK = Math.max(50, b.chamberTemp + 273.15)
  const pChamberAbs = (totChamberGasSL / cStats.geoVolL) * (tChamberK / 298.15)
  b.chamberPress =
    totChamberGasSL > 1 ? +Math.min(cStats.maxBar, Math.max(0, pChamberAbs - 1.0)).toFixed(2) : 0

  return { heating, effHeatCap }
}
