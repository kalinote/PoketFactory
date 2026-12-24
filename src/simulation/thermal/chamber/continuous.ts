import { liquidRules } from '@/data/phase'
import { FLUIDS } from '@/data/fluids'
import { applyProcessHeat } from '../process'
import { EMERGENT_RULES } from '@/data/reactions'
import { getFluidPhasePoints, getFluidTotal } from '@/simulation/fluid/properties'

import { SUBSTANCES } from '@/data/substances'
import { absorption } from '../../fluid/solutions'
import { releaseFeedGas } from '../../fluid/feedSolutions'
import {
  addStock,
  liquidInventory,
  liquidAmount,
  setLiquid,
  surfaceRemainder,
} from '../../chemistry/inventory'
import { contact, gasInventory } from '../../chemistry/kinetics'
import { reactSurface, surfaceInventory } from './coal'
import type { ChamberStep, GasOutlets } from './context'

const liquidReactions = EMERGENT_RULES.filter(
  (r) => r.liquidInputs && !r.useBoilPoint && (r.gasInputs || r.solidInputs),
)
const gasReactions = EMERGENT_RULES.filter((r) => r.gasInputs)
export function runContinuousReactions(
  { b, cStats, dt }: ChamberStep,
  { openGasPushPorts }: GasOutlets,
  effHeatCap: number,
  exhaust: number,
) {
  // Competing processes share the same thermal and outlet budgets.
  // A compatible reactive liquid with its partner present is retained for
  // the next charge. The remaining feeds can boil into the exhaust.
  let room = cStats.gasOutBlock - getFluidTotal(b.gasOutBuf)
  b.boilingNow = false
  b.boilingLiquid = undefined
  if (room > 0 && dt > 0 && (b.waterInL || b.ch3ohInL || b.liquidFeed)) {
    if (b.liquidFeed && absorption.some((a) => b.liquidFeed?.[a.key])) {
      const stock = liquidInventory(b)
      const heat = releaseFeedGas(stock, b.gasOutBuf, cStats.geoVolL, room, b.chamberTemp, dt, effHeatCap)
      for (const a of absorption) {
        setLiquid(b, a.key, stock[a.key] ?? 0)
        setLiquid(b, a.solvent, stock[a.solvent] ?? 0)
      }
      const left = cStats.gasOutBlock - getFluidTotal(b.gasOutBuf)
      if (left < room) b.gasOutTemp = b.chamberTemp
      room = left
      if (heat) applyProcessHeat(b, heat, dt, 'phase')
    }
    for (const phase of liquidRules.values()) {
      const { liquid, gas: vapor, slPerL, vaporization } = phase
      const n = liquidAmount(b, liquid)
      if (n <= 1e-8 || room <= 0) continue
      const boilPtC = getFluidPhasePoints(liquid, b.chamberPress || 0).boilC
      if (!(b.chamberTemp >= boilPtC + 0.5)) continue
      const protectedL =
        b.legacy &&
        liquidReactions.some(
          (rule) =>
            rule.liquidInputs?.[liquid] &&
            Object.keys(rule.gasInputs ?? {}).every(
              (k) => (b.gasesIn[k] ?? 0) + (b.gasOutBuf[k] ?? 0) > 0.5,
            ) &&
            Object.keys(rule.solidInputs ?? {}).every((k) => b.solids.some((s) => s.type === k)),
        )
      if (protectedL) continue
      const superheat = Math.min(2.4, Math.max(0.45, (b.chamberTemp - boilPtC) / 180))
      const boilL = Math.min(
        n,
        cStats.spec.phaseRate * superheat * dt,
        room / slPerL,
        ((b.chamberTemp - boilPtC) * effHeatCap) / vaporization,
      )
      if (boilL <= 1e-10) continue
      const amount = boilL * slPerL
      room -= amount
      setLiquid(b, liquid, n - boilL)
      b.gasOutBuf[vapor] = (b.gasOutBuf[vapor] || 0) + amount
      b.gasOutTemp = b.chamberTemp
      applyProcessHeat(b, -boilL * vaporization, dt, 'phase')
      b.boilingNow = true
      b.boilingLiquid = liquid
      if (!b.activeRuleId) b.lastRuleId = SUBSTANCES[phase.id].legacyBoilRule ?? null
    }
  }
  const gasBlocked = room <= 1e-6

  b.gasifyingNow = b.combustingNow = false
  const gas = gasInventory(b)
  const { solids, total } = surfaceInventory(b)
  const area = Math.min(1.8, Math.max(1, Math.cbrt(total)))
  const exposure = contact(b, gas, area, exhaust, cStats.geoVolL)
  if (cStats.spec.surface && total > 0 && !gasBlocked && openGasPushPorts.length && dt > 0)
    reactSurface(b, gas, solids, exposure, dt, cStats, effHeatCap)

  return gasBlocked
}

export function superheatGas(
  { b, cStats, dt, isFurnace, targetT }: ChamberStep,
  { openGasPushPorts, canExportGasViaPorts }: GasOutlets,
  gasBlocked: boolean,
) {
  if (!b.legacy) {
    // Only an actual reserved batch has left the gas inventory. The inlet
    // and exhaust share one composition even when the outlet is blocked.
    const incoming = getFluidTotal(b.gasesIn)
    if (!incoming || !dt) return false
    const out = getFluidTotal(b.gasOutBuf)
    const total = incoming + out
    const residence = cStats.geoVolL / cStats.spec.exchangeRate
    const holdup = (cStats.geoVolL * (1 + cStats.maxBar) * 298.15) / Math.max(50, 273.15 + b.chamberTemp)
    const pass = Math.max(
      0,
      Math.min(
        incoming,
        Math.max((incoming * dt) / residence, incoming - holdup),
        cStats.spec.gasRate * dt,
        cStats.gasOutBlock - out,
      ),
    )
    const gas = gasInventory(b)
    b.gasesIn = {}
    b.gasOutBuf = {}
    addStock(b.gasesIn, gas, (incoming - pass) / total)
    addStock(b.gasOutBuf, gas, (out + pass) / total)
    b.gasOutTemp = b.chamberTemp
    if (pass <= 0 || b.chamberTemp <= 120) return false
    let heat = 0
    for (const [key, n] of Object.entries(gas)) heat += (FLUIDS[key]?.cp ?? 1.2) * n
    applyProcessHeat(
      b,
      -Math.min((b.chamberTemp - 120) * (b.thermal?.capacity ?? 320), ((heat * pass) / total) * 0.006 * 320),
      dt,
    )
    return true
  }
  // 5b. Thermal Gas Heating Pass-Through: dynamically protect all potential reactant gases from EMERGENT_RULES;
  // only truly non-reacting gases pass through heated to chamberTemp (e.g. steam superheating).
  let superheating = false
  if (!gasBlocked && openGasPushPorts.length > 0 && b.chamberTemp >= 150 && getFluidTotal(b.gasesIn) > 0) {
    const protectedGases = new Set<string>()
    const effectiveMaxT = Math.max(
      b.chamberTemp,
      !isFurnace && b.powered && targetT > 0
        ? targetT
        : isFurnace && b.burnEnabled !== false
          ? 950
          : b.chamberTemp,
    )
    for (const rule of gasReactions) {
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
      } else if (
        rule.liquidInputs &&
        Object.keys(rule.liquidInputs).every((k) => liquidAmount(b, k) > 1e-8)
      ) {
        for (const gk of gasKeys) protectedGases.add(gk)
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
      if (amt <= 1e-8 || protectedGases.has(gk) || !canExportGasViaPorts(gk)) continue
      const passSL = Math.min(amt, cStats.spec.gasRate * dt, cStats.gasOutBlock - getFluidTotal(b.gasOutBuf))
      if (passSL > 1e-8) {
        b.gasesIn[gk] = Math.max(0, amt - passSL)
        if (b.gasesIn[gk] < 1e-8) delete b.gasesIn[gk]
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
