import { FLUIDS } from '@/data/fluids'
import { EMERGENT_RULES } from '@/data/reactions'
import { getFluidPhasePoints, getFluidTotal } from '@/simulation/fluid/properties'

import type { ChamberStep, GasOutlets } from './context'

export function runContinuousReactions(
  { b, cStats, dt }: ChamberStep,
  { openGasPushPorts }: GasOutlets,
  effHeatCap: number,
) {
  // 3b. Continuous smooth boiling for liquid water (realistic boiler physics, zero 1.2s pulsing!)
  const gasBlocked = getFluidTotal(b.gasOutBuf) >= cStats.gasOutBlock
  const boilPtC = getFluidPhasePoints('water', b.chamberPress || 0).boilC
  b.boilingNow = false
  if ((b.waterInL || 0) > 0.002 && b.chamberTemp >= boilPtC + 0.5 && !gasBlocked) {
    const superheat = Math.min(2.4, Math.max(0.45, (b.chamberTemp - boilPtC) / 180))
    const boilL = Math.min(b.waterInL, 0.42 * superheat * dt)
    if (boilL > 1e-5) {
      const steamSL = boilL * 1358.7 // exact mass conservation: 1 L water = 1358.7 SL steam
      b.waterInL = Math.max(0, b.waterInL - boilL)
      b.gasOutBuf.steam = (b.gasOutBuf.steam || 0) + steamSL
      b.gasOutTemp = b.chamberTemp
      b.chamberTemp = Math.max(boilPtC, b.chamberTemp - (boilL * 64000) / effHeatCap)
      b.boilingNow = true
      if (!b.activeRuleId) b.lastRuleId = 'water_vaporization'
    }
  }

  // 3b2. Continuous coal-bed water-gasification (C + H2O(g) -> CO + H2 at >=800°C):
  // Eliminates 1020SL batch bursts / 2.5s waiting gaps while keeping exact 1:1020:1020:1020 stoichiometry!
  b.gasifyingNow = false
  const wgReqT = Math.max(150, 800 - cStats.tempReduction)
  if (!gasBlocked && openGasPushPorts.length > 0 && b.chamberTemp >= wgReqT) {
    const availWgSteam = (b.gasesIn.steam || 0) + (b.gasOutBuf.steam || 0)
    const hasCoalBed = (b.gasifyCoalRem || 0) > 1e-4 || b.solids.some((s) => s.type === 'coal')
    if (availWgSteam > 0.5 && hasCoalBed) {
      const maxRateSL = (1020 / 1.5) * cStats.speedMult * dt
      const reactSL = Math.min(availWgSteam, maxRateSL)
      const coalNeed = reactSL / 1020
      if ((b.gasifyCoalRem || 0) < coalNeed) {
        const ci = b.solids.findIndex((s) => s.type === 'coal')
        if (ci >= 0) {
          b.solids.splice(ci, 1)
          b.gasifyCoalRem = (b.gasifyCoalRem || 0) + 1.0
        }
      }
      const actualCoal = Math.min(coalNeed, b.gasifyCoalRem || 0)
      const actualSL = actualCoal * 1020
      if (actualSL > 0.05) {
        b.gasifyCoalRem = Math.max(0, (b.gasifyCoalRem || 0) - actualCoal)
        let remS = actualSL
        const fromIn = Math.min(b.gasesIn.steam || 0, remS)
        b.gasesIn.steam = Math.max(0, (b.gasesIn.steam || 0) - fromIn)
        if (b.gasesIn.steam < 0.005) delete b.gasesIn.steam
        remS -= fromIn
        if (remS > 0 && (b.gasOutBuf.steam || 0) > 0) {
          b.gasOutBuf.steam = Math.max(0, (b.gasOutBuf.steam ?? 0) - remS)
          if (b.gasOutBuf.steam < 0.005) delete b.gasOutBuf.steam
        }
        b.gasOutBuf.co = (b.gasOutBuf.co || 0) + actualSL
        b.gasOutBuf.h2 = (b.gasOutBuf.h2 || 0) + actualSL
        b.gasOutTemp = b.chamberTemp
        b.chamberTemp = Math.max(-40, b.chamberTemp - 65 * actualCoal)
        b.gasifyingNow = true
        if (!b.activeRuleId) b.lastRuleId = 'water_gas_reaction'
      }
    }
  }

  // 3b3. Continuous coal-bed Boudouard reduction (C + CO2 -> 2CO at >=850°C):
  const boudReqT = Math.max(150, 850 - cStats.tempReduction)
  if (!gasBlocked && openGasPushPorts.length > 0 && b.chamberTemp >= boudReqT) {
    const availCo2 = (b.gasesIn.co2 || 0) + (b.gasOutBuf.co2 || 0)
    const hasCoalBed = (b.gasifyCoalRem || 0) > 1e-4 || b.solids.some((s) => s.type === 'coal')
    if (availCo2 > 0.5 && hasCoalBed) {
      const maxRateSL = (1020 / 1.5) * cStats.speedMult * dt
      const reactSL = Math.min(availCo2, maxRateSL)
      const coalNeed = reactSL / 1020
      if ((b.gasifyCoalRem || 0) < coalNeed) {
        const ci = b.solids.findIndex((s) => s.type === 'coal')
        if (ci >= 0) {
          b.solids.splice(ci, 1)
          b.gasifyCoalRem = (b.gasifyCoalRem || 0) + 1.0
        }
      }
      const actualCoal = Math.min(coalNeed, b.gasifyCoalRem || 0)
      const actualSL = actualCoal * 1020
      if (actualSL > 0.05) {
        b.gasifyCoalRem = Math.max(0, (b.gasifyCoalRem || 0) - actualCoal)
        let remC = actualSL
        const fromIn = Math.min(b.gasesIn.co2 || 0, remC)
        b.gasesIn.co2 = Math.max(0, (b.gasesIn.co2 || 0) - fromIn)
        if (b.gasesIn.co2 < 0.005) delete b.gasesIn.co2
        remC -= fromIn
        if (remC > 0 && (b.gasOutBuf.co2 || 0) > 0) {
          b.gasOutBuf.co2 = Math.max(0, (b.gasOutBuf.co2 ?? 0) - remC)
          if (b.gasOutBuf.co2 < 0.005) delete b.gasOutBuf.co2
        }
        b.gasOutBuf.co = (b.gasOutBuf.co || 0) + actualSL * 2
        b.gasOutTemp = b.chamberTemp
        b.chamberTemp = Math.max(-40, b.chamberTemp - 75 * actualCoal)
        b.gasifyingNow = true
        if (!b.activeRuleId) b.lastRuleId = 'boudouard_reaction'
      }
    }
  }

  // 3b4. Continuous coal-bed oxidation (2C + O2 -> 2CO under high-carbon/limited-O2, or C + O2 -> CO2):
  b.combustingNow = false
  const combReqT = Math.max(150, 450 - cStats.tempReduction)
  if (!gasBlocked && openGasPushPorts.length > 0 && b.chamberTemp >= combReqT) {
    const availO2 = (b.gasesIn.o2 || 0) + (b.gasOutBuf.o2 || 0)
    const coalCount = b.solids.filter((s) => s.type === 'coal').length
    const hasCoalBed = (b.gasifyCoalRem || 0) > 1e-4 || coalCount > 0
    if (availO2 > 0.5 && hasCoalBed) {
      const partialReqT = Math.max(150, 550 - cStats.tempReduction)
      const highCarbReqT = Math.max(150, 650 - cStats.tempReduction)
      const effCoalBeds = coalCount + ((b.gasifyCoalRem || 0) > 0.1 ? 1 : 0)
      const o2RateLS = availO2 / Math.max(0.016, dt)
      const isHighCarbon = effCoalBeds >= 2 && b.chamberTemp >= highCarbReqT
      const isLimitedO2 = o2RateLS < 360
      const doPartial =
        b.chamberTemp >= partialReqT &&
        b.gasFilter !== 'co2' &&
        (isHighCarbon || isLimitedO2 || b.gasFilter === 'co')
      const o2PerCoal = doPartial ? 510 : 1020
      const maxRateSL = (o2PerCoal / 1.4) * cStats.speedMult * dt
      const reactSL = Math.min(availO2, maxRateSL)
      const coalNeed = reactSL / o2PerCoal
      if ((b.gasifyCoalRem || 0) < coalNeed) {
        const ci = b.solids.findIndex((s) => s.type === 'coal')
        if (ci >= 0) {
          b.solids.splice(ci, 1)
          b.gasifyCoalRem = (b.gasifyCoalRem || 0) + 1.0
        }
      }
      const actualCoal = Math.min(coalNeed, b.gasifyCoalRem || 0)
      const actualO2 = actualCoal * o2PerCoal
      if (actualO2 > 0.05) {
        b.gasifyCoalRem = Math.max(0, (b.gasifyCoalRem || 0) - actualCoal)
        let remO = actualO2
        const fromIn = Math.min(b.gasesIn.o2 || 0, remO)
        b.gasesIn.o2 = Math.max(0, (b.gasesIn.o2 || 0) - fromIn)
        if (b.gasesIn.o2 < 0.005) delete b.gasesIn.o2
        remO -= fromIn
        if (remO > 0 && (b.gasOutBuf.o2 || 0) > 0) {
          b.gasOutBuf.o2 = Math.max(0, (b.gasOutBuf.o2 ?? 0) - remO)
          if (b.gasOutBuf.o2 < 0.005) delete b.gasOutBuf.o2
        }
        if (doPartial) {
          b.gasOutBuf.co = (b.gasOutBuf.co || 0) + actualCoal * 1020
          b.chamberTemp = Math.min(3200, b.chamberTemp + 85 * actualCoal)
          if (!b.activeRuleId) b.lastRuleId = 'coal_partial_combustion'
        } else {
          b.gasOutBuf.co2 = (b.gasOutBuf.co2 || 0) + actualCoal * 1020
          b.chamberTemp = Math.min(3200, b.chamberTemp + 190 * actualCoal)
          if (!b.activeRuleId) b.lastRuleId = 'coal_complete_combustion'
        }
        b.gasOutTemp = b.chamberTemp
        b.combustingNow = true
      }
    }
  }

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
      const reqT = Math.max(150, (rule.minTempC || 150) - cStats.tempReduction)
      if (effectiveMaxT + 10 < reqT) continue
      const gasKeys = Object.keys(rule.gasInputs)
      if (rule.solidInputs) {
        let solidsMatch = true
        for (const sk of Object.keys(rule.solidInputs)) {
          const hasSolid =
            b.solids.some((s) => s.type === sk) || (sk === 'coal' && (b.gasifyCoalRem || 0) > 1e-4)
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
        b.chamberTemp = Math.max(120, b.chamberTemp - passSL * cpG * 0.006)
        superheating = true
      }
    }
  }

  return superheating
}
