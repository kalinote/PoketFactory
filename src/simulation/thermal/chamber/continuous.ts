import { liquidRules } from '@/data/phase'
import { FLUIDS } from '@/data/fluids'
import { applyProcessHeat } from '../process'
import { EMERGENT_RULES } from '@/data/reactions'
import { getFluidPhasePoints, getFluidTotal } from '@/simulation/fluid/properties'

import { surfaceRemainder } from '../../chemistry/inventory'
import { contact, gasInventory } from '../../chemistry/kinetics'
import { reactSurface, surfaceInventory } from './coal'
import type { ChamberStep, GasOutlets } from './context'

export function runContinuousReactions(
  { b, cStats, dt }: ChamberStep,
  { openGasPushPorts }: GasOutlets,
  effHeatCap: number,
  exhaust: number,
) {
  // 3b. Continuous smooth boiling for liquid water (realistic boiler physics, zero 1.2s pulsing!)
  const gasBlocked = getFluidTotal(b.gasOutBuf) >= cStats.gasOutBlock
  const water = liquidRules.get('water')
  const boilPtC = getFluidPhasePoints('water', b.chamberPress || 0).boilC
  b.boilingNow = false
  if (water && (b.waterInL || 0) > 0.002 && b.chamberTemp >= boilPtC + 0.5 && !gasBlocked) {
    const superheat = Math.min(2.4, Math.max(0.45, (b.chamberTemp - boilPtC) / 180))
    const boilL = Math.min(
      b.waterInL,
      0.42 * superheat * dt,
      ((b.chamberTemp - boilPtC) * effHeatCap) / water.vaporization,
    )
    if (boilL > 1e-5) {
      const steamSL = boilL * water.slPerL
      b.waterInL = Math.max(0, b.waterInL - boilL)
      b.gasOutBuf.steam = (b.gasOutBuf.steam || 0) + steamSL
      b.gasOutTemp = b.chamberTemp
      applyProcessHeat(b, -boilL * water.vaporization, dt, 'phase')
      b.boilingNow = true
      if (!b.activeRuleId) b.lastRuleId = 'water_vaporization'
    }
  }

  b.gasifyingNow = b.combustingNow = false
  const gas = gasInventory(b)
  const { solids, total } = surfaceInventory(b)
  const area = Math.min(1.8, Math.max(1, Math.cbrt(total)))
  const exposure = contact(b, gas, area, exhaust, cStats.geoVolL)
  if (total > 0 && !gasBlocked && openGasPushPorts.length && dt > 0)
    reactSurface(b, gas, solids, exposure, dt, cStats, effHeatCap)

  return gasBlocked
}

export function superheatGas(
  { b, cStats, dt, isFurnace, targetT }: ChamberStep,
  { openGasPushPorts, canExportGasViaPorts }: GasOutlets,
  gasBlocked: boolean,
) {
  // 5b. Thermal Gas Heating Pass-Through: dynamically protect all potential reactant gases from EMERGENT_RULES;
  // only truly non-reacting gases pass through heated to chamberTemp (e.g. steam superheating).
  let superheating = false
  if (!gasBlocked && openGasPushPorts.length > 0 && b.chamberTemp >= 150) {
    const protectedGases = new Set<string>()
    const effectiveMaxT = Math.max(
      b.chamberTemp,
      !isFurnace && b.powered && targetT > 0
        ? targetT
        : isFurnace && b.burnEnabled !== false
          ? 950
          : b.chamberTemp,
    )
    for (const rule of EMERGENT_RULES) {
      if (!rule.gasInputs) continue
      const reqT = Math.max(150, rule.minTempC - (rule.catalytic ? cStats.tempReduction : 0))
      // External heat may arrive through a conduit even with the heater off.
      if (effectiveMaxT + 10 < reqT && rule.id !== b.thermal?.candidate) continue
      const gasKeys = Object.keys(rule.gasInputs)
      if (rule.solidInputs) {
        let solidsMatch = true
        for (const sk of Object.keys(rule.solidInputs)) {
          const hasSolid = b.solids.some((s) => s.type === sk) || surfaceRemainder(b, sk) > 1e-4
          if (!hasSolid) {
            solidsMatch = false
            break
          }
        }
        if (solidsMatch) {
          for (const gk of gasKeys) protectedGases.add(gk)
        }
      } else if (gasKeys.length >= 2) {
        // Pure gas-phase reaction (e.g. H2 + O2, CO2 + H2): protect when at least 2 partner gases are present
        let presentCnt = 0
        for (const gk of gasKeys) {
          if ((b.gasesIn[gk] || 0) + (b.gasOutBuf[gk] || 0) > 0.5) presentCnt++
        }
        if (presentCnt >= 2) {
          for (const gk of gasKeys) protectedGases.add(gk)
        }
      }
    }
    for (const [gk, amt] of Object.entries(b.gasesIn)) {
      if (amt <= 0.5 || protectedGases.has(gk) || !canExportGasViaPorts(gk)) continue
      const passSL = Math.min(amt, 900 * dt)
      if (passSL > 0.05) {
        b.gasesIn[gk] = Math.max(0, amt - passSL)
        if (b.gasesIn[gk] < 0.005) delete b.gasesIn[gk]
        b.gasOutBuf[gk] = (b.gasOutBuf[gk] || 0) + passSL
        b.gasOutTemp = b.chamberTemp
        // Realistic sensible heat absorption from chamber wall
        const cpG = (FLUIDS[gk] && FLUIDS[gk].cp) || 1.2
        applyProcessHeat(
          b,
          -Math.min((b.chamberTemp - 120) * (b.thermal?.capacity ?? 320), passSL * cpG * 0.006 * 320),
          dt,
        )
        superheating = true
      }
    }
  }

  return superheating
}
