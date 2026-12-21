import {
  getChamberHost,
  getChamberStats,
  isChamberDirFuelIn,
  isChamberDirGasOut,
  isChamberDirSolidOut,
} from '@/buildings/chambers'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isChamber, isContainer } from '@/buildings/guards'
import { getPortFilterList, isPortClosed, isTankPortFluidAllowed } from '@/buildings/ports'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import type { Chamber, ChamberTile, Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { AMBIENT_TEMP, DX, DY, FUEL_SPECS, SMELTER_MAX_TEMP_C, SMELT_TIME } from '@/data/balance'
import { POWER_DEMAND } from '@/data/buildings'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { CHEMICAL_REACTIONS, EMERGENT_RULES } from '@/data/reactions'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { tryRemeltComposedSolids } from '@/simulation/chemistry/remelt'
import { addEnvHeat, coolAndEmitEnvHeat, getEnvTemp } from '@/simulation/environment/temperature'
import {
  ensureFluidsMap,
  getFluidPhasePoints,
  getFluidTotal,
  getPressureTier,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, inBounds } from '@/world/grid'

export function stepChamber(game: GameState, x: number, y: number, b: Chamber, dt: number) {
  const isFurnace = b.type === 'furnace'
  const pFactor = isFurnace ? 1 : b.powered ? b.powerRatio : 0
  if (!Array.isArray(b.solids)) b.solids = []
  if (!b.gasesIn) b.gasesIn = {}
  if (!b.gasOutBuf) b.gasOutBuf = {}
  if (typeof b.chamberTemp !== 'number') b.chamberTemp = AMBIENT_TEMP
  const targetT = typeof b.targetTempC === 'number' ? b.targetTempC : 750

  const cStats = getChamberStats(game, x, y)
  const chamberTiles: (Position & { obj: ChamberTile })[] = [{ x, y, obj: b }]
  for (const e of cStats.exts) {
    chamberTiles.push({ x: e.x, y: e.y, obj: e.b })
  }

  // 1. Pull reactant gases & liquid water across all connected chamber tiles (host + extensions)
  for (const ct of chamberTiles) {
    for (const d of DIRECTIONS) {
      if (
        isPortClosed(ct.obj, d) ||
        isChamberDirSolidOut(ct.obj, d) ||
        isChamberDirGasOut(ct.obj, d) ||
        isChamberDirFuelIn(ct.obj, d)
      )
        continue
      const _cSrc = resolveFluidSourceAcrossBridge(game, ct.x, ct.y, d)
      if (!_cSrc) continue
      const nb = _cSrc.b
      if (!nb || !isContainer(nb)) continue
      const nbTier = getPressureTier(nb.type)
      const fMap = ensureFluidsMap(nb)
      let tookAny = false
      const vMult = nb.type === 'valve' ? (nb.open ? (nb.flowRate ?? 1.0) : 0) : 1.0
      if (vMult > 0) {
        const nbOutDir = (d + 2) % 4
        if (nbTier === 'low') {
          for (const gk of ['o2', 'co', 'co2', 'steam', 'h2']) {
            if (
              (b.gasesIn[gk] || 0) < cStats.gasInCap &&
              (fMap[gk] || 0) > 0.5 &&
              isTankPortFluidAllowed(game, _cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, gk)
            ) {
              const take = Math.min(fMap[gk] ?? 0, cStats.gasInCap - (b.gasesIn[gk] || 0), 900 * vMult * dt)
              fMap[gk] = (fMap[gk] ?? 0) - take
              b.gasesIn[gk] = (b.gasesIn[gk] || 0) + take
              if ((nb.temp ?? AMBIENT_TEMP) > b.chamberTemp) {
                b.chamberTemp += (nb.temp - b.chamberTemp) * Math.min(0.08, take * 0.00012)
              }
              tookAny = true
            }
          }
        }
        if (
          (b.waterInL || 0) < 2.5 + cStats.extCount * 1.5 &&
          (fMap.water || 0) > 0.001 &&
          isTankPortFluidAllowed(game, _cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, 'water')
        ) {
          const feedRate = nbTier === 'high' ? 3.5 : 2.0
          const takeW = Math.min(
            fMap.water ?? 0,
            2.5 + cStats.extCount * 1.5 - (b.waterInL || 0),
            feedRate * vMult * dt,
          )
          fMap.water = (fMap.water ?? 0) - takeW
          b.waterInL = (b.waterInL || 0) + takeW
          tookAny = true
        }
        if (
          (b.ch3ohInL || 0) < 2.5 + cStats.extCount * 1.5 &&
          (fMap.ch3oh || 0) > 0.001 &&
          isTankPortFluidAllowed(game, _cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, 'ch3oh')
        ) {
          const feedRate = nbTier === 'high' ? 3.5 : 2.0
          const takeM = Math.min(
            fMap.ch3oh ?? 0,
            2.5 + cStats.extCount * 1.5 - (b.ch3ohInL || 0),
            feedRate * vMult * dt,
          )
          fMap.ch3oh = (fMap.ch3oh ?? 0) - takeM
          b.ch3ohInL = (b.ch3ohInL || 0) + takeM
          tookAny = true
        }
      }
      if (tookAny) syncLegacyFluidFields(nb)
    }
  }

  // 2. Push buffered output liquids & gases across ALL gasOutMask ports (v40 multi-port + 2-pass whitelist routing)
  type OutputPort = { d: number; gx: number; gy: number; filter: string[] }
  const openGasPushPorts: OutputPort[] = []
  for (const ct of chamberTiles) {
    for (const d of DIRECTIONS) {
      if (!isChamberDirGasOut(ct.obj, d)) continue
      const gx = ct.x + DX[d]
      const gy = ct.y + DY[d]
      if (!inBounds(gx, gy)) continue
      const gTarget = getBuildingAt(game, gx, gy)
      if (gTarget && (isChamber(gTarget) || gTarget.type === 'chamber_ext')) {
        const gHost = isChamber(gTarget) ? { b: gTarget } : getChamberHost(game, gx, gy)
        if (gHost && gHost.b === b) continue // never loop fluid back into own chamber
      }
      const flt = getPortFilterList(ct.obj, d).filter((k) => !!FLUIDS[k])
      openGasPushPorts.push({ d, gx, gy, filter: flt })
    }
  }
  const claimedFluidsAll = new Set<string>()
  for (const p of openGasPushPorts) {
    for (const k of p.filter) claimedFluidsAll.add(k)
  }
  const canExportGasViaPorts = (gk: string) =>
    openGasPushPorts.some((p) => p.filter.length === 0 || p.filter.includes(gk))
  if (openGasPushPorts.length > 0 && b.liqOutBuf && getFluidTotal(b.liqOutBuf) > 0.005) {
    const outT = Math.max(AMBIENT_TEMP, b.gasOutTemp || b.chamberTemp)
    const pushLiqSubset = (p: OutputPort, keys: string[]) => {
      const subMap: Amounts = {}
      let subTot = 0
      for (const k of keys) {
        const v = b.liqOutBuf[k] || 0
        if (v > 0.002) {
          subMap[k] = v
          subTot += v
        }
      }
      if (subTot <= 0.005) return
      const sentL = pushFluidToTarget(
        game,
        p.gx,
        p.gy,
        p.d,
        subMap,
        Math.min(subTot, 12 * dt),
        outT,
        'low',
        2.4,
      )
      if (sentL > 1e-5) {
        const frac = Math.min(1, sentL / subTot)
        for (const [k, amount] of Object.entries(subMap)) {
          b.liqOutBuf[k] = Math.max(0, (b.liqOutBuf[k] || 0) - amount * frac)
          if (b.liqOutBuf[k] < 0.002) delete b.liqOutBuf[k]
        }
      }
    }
    // Pass A: explicit whitelist ports
    for (const p of openGasPushPorts) {
      if (p.filter.length === 0) continue
      pushLiqSubset(p, p.filter)
    }
    // Pass B: unfiltered auto ports (only unclaimed liquids)
    const autoLiqPorts = openGasPushPorts.filter((p) => p.filter.length === 0)
    for (const p of autoLiqPorts) {
      const unclaimed = Object.keys(b.liqOutBuf).filter(
        (k) => (b.liqOutBuf[k] || 0) > 0.005 && !claimedFluidsAll.has(k),
      )
      if (unclaimed.length === 0) break
      pushLiqSubset(p, unclaimed)
    }
  }
  const rawBp = Math.min(cStats.maxBar * 0.96, b.backPressBar || 0)
  const bpEff = isFurnace
    ? (b.burnTimer || 0) > 0
      ? 1.0
      : b.burnEnabled === false
        ? 0.35
        : Math.max(0.35, Math.min(1.0, ((b.chamberTemp ?? AMBIENT_TEMP) - AMBIENT_TEMP) / 600))
    : pFactor
  const targetBp = +(rawBp * bpEff).toFixed(2)
  b.effectiveBackPressBar = targetBp
  const bpOpenFrac =
    targetBp <= 0.05
      ? 1.0
      : Math.max(
          0,
          Math.min(1, ((b.chamberPress || 0) - targetBp) / Math.max(0.4, Math.min(1.0, targetBp * 0.08))),
        )
  if (openGasPushPorts.length > 0 && getFluidTotal(b.gasOutBuf) > 0.01 && bpOpenFrac > 0.01) {
    const outT = Math.max(AMBIENT_TEMP, b.gasOutTemp || b.chamberTemp)
    const outP = Math.max(targetBp > 0 ? targetBp : 1.2, b.chamberPress || 0)
    const getOutTier = (gx: number, gy: number) => {
      const gt = inBounds(gx, gy) ? getBuildingAt(game, gx, gy) : null
      return gt && getPressureTier(gt.type) === 'high' && outP >= 3.0 ? 'high' : 'low'
    }
    const pushGasSubset = (p: OutputPort, keys: string[]) => {
      const subMap: Amounts = {}
      let subTot = 0
      for (const k of keys) {
        const v = b.gasOutBuf[k] || 0
        if (v > 0.01) {
          subMap[k] = v
          subTot += v
        }
      }
      if (subTot <= 0.01) return false
      const sendWant = Math.min(subTot, 1200 * bpOpenFrac * dt)
      const sent = pushFluidToTarget(
        game,
        p.gx,
        p.gy,
        p.d,
        subMap,
        sendWant,
        outT,
        getOutTier(p.gx, p.gy),
        outP,
      )
      if (sent > 1e-4) {
        const frac = Math.min(1, sent / subTot)
        for (const [k, amount] of Object.entries(subMap)) {
          b.gasOutBuf[k] = Math.max(0, (b.gasOutBuf[k] || 0) - amount * frac)
          if (b.gasOutBuf[k] < 0.005) delete b.gasOutBuf[k]
        }
        return true
      }
      return false
    }
    // Pass A: explicit whitelist ports (round-robin start when multiple ports claim same gas)
    const fltGasPorts = openGasPushPorts.filter((p) => p.filter.length > 0)
    const rrG = (b.gasPortRR || 0) % Math.max(1, fltGasPorts.length)
    let anyFltGasSent = false
    for (let i = 0; i < fltGasPorts.length; i++) {
      const p = requiredAt(fltGasPorts, (rrG + i) % fltGasPorts.length)
      if (pushGasSubset(p, p.filter)) anyFltGasSent = true
    }
    if (anyFltGasSent && fltGasPorts.length > 1) b.gasPortRR = (rrG + 1) % fltGasPorts.length
    // Pass B: auto gas ports (exclude explicitly claimed gases; auto-split distinct gases across multiple auto ports)
    const autoGasPorts = openGasPushPorts.filter((p) => p.filter.length === 0)
    const unclaimedKeys = Object.keys(b.gasOutBuf).filter(
      (k) => (b.gasOutBuf[k] || 0) > 0.01 && !claimedFluidsAll.has(k),
    )
    for (let apIdx = 0; apIdx < autoGasPorts.length; apIdx++) {
      const p = requiredAt(autoGasPorts, apIdx)
      const activeKeys = unclaimedKeys.filter((k) => (b.gasOutBuf[k] || 0) > 0.01)
      if (activeKeys.length === 0) break
      if (autoGasPorts.length > 1 && activeKeys.length > 1) {
        pushGasSubset(p, [requiredAt(activeKeys, apIdx % activeKeys.length)])
      } else {
        pushGasSubset(p, activeKeys)
      }
    }
  }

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

  if (!Array.isArray(b.outputQueue)) b.outputQueue = []
  if (b.outputItem) {
    b.outputQueue.push({ type: b.outputItem, temp: b.outputTemp ?? b.chamberTemp })
    b.outputItem = null
  }

  // Count usable open solid & gas output ports across the entire chamber system (host + extensions, multi-port v40)
  const openSolidPorts = []
  const openGasPorts = []
  for (const ct of chamberTiles) {
    for (const d of DIRECTIONS) {
      const nx = ct.x + DX[d],
        ny = ct.y + DY[d]
      const neighbor = getBuildingAt(game, nx, ny)
      if (isChamber(neighbor) || neighbor?.type === 'chamber_ext') continue
      if (isChamberDirSolidOut(ct.obj, d)) {
        openSolidPorts.push({
          ct,
          d,
          sx: nx,
          sy: ny,
          filter: getPortFilterList(ct.obj, d).filter((k) => !!ITEMS[k]),
        })
      } else if (isChamberDirGasOut(ct.obj, d)) {
        openGasPorts.push({
          ct,
          d,
          gx: nx,
          gy: ny,
          filter: getPortFilterList(ct.obj, d).filter((k) => !!FLUIDS[k]),
        })
      }
    }
  }

  // 3c. Emergent remelting of composed cast solids (e.g. ice gears -> water, alloy gears -> molten alloy!)
  if (!b.liqOutBuf) b.liqOutBuf = {}
  tryRemeltComposedSolids(b, b.liqOutBuf, b.chamberTemp)

  // 4. Emergent chemical rule matching purely by (chamberTemp, chamberPress, reactants, catalyst, C/O ratio)
  b.portWarn = ''
  b.pendingRuleId = null
  const outQueueFull = b.outputQueue.length >= 4 + cStats.extCount * 2
  if (!b.activeRuleId && !outQueueFull) {
    for (const rule of EMERGENT_RULES) {
      if (
        rule.id === 'water_vaporization' ||
        rule.id === 'water_gas_reaction' ||
        rule.id === 'boudouard_reaction' ||
        rule.id === 'coal_partial_combustion' ||
        rule.id === 'coal_complete_combustion'
      )
        continue // handled continuously in step 3b/3b2/3b3/3b4 above
      if (gasBlocked) {
        if (!rule.gasInputs) continue
        let drawFromOut = 0
        for (const [gk, amt] of Object.entries(rule.gasInputs)) {
          drawFromOut += Math.min(b.gasOutBuf[gk] || 0, amt)
        }
        const outGasSum = rule.gasOutputs ? Object.values(rule.gasOutputs).reduce((s, v) => s + v, 0) : 0
        const outAllExportable =
          !rule.gasOutputs || Object.keys(rule.gasOutputs).every((gk: string) => canExportGasViaPorts(gk))
        if (drawFromOut <= 0.5 || (outGasSum > drawFromOut + 0.5 && !outAllExportable)) continue
      }
      const reqTemp = rule.useBoilPoint
        ? getFluidPhasePoints(rule.useBoilPoint, b.chamberPress || 0).boilC
        : Math.max(150, rule.minTempC - cStats.tempReduction)
      if (b.chamberTemp + 0.5 < reqTemp) continue
      if (rule.minPressBar && (b.chamberPress || 0) + 0.05 < rule.minPressBar) continue
      let ok = true
      if (rule.liquidInputs) {
        for (const [lk, amt] of Object.entries(rule.liquidInputs)) {
          if (lk === 'water' && (b.waterInL || 0) < amt) {
            ok = false
            break
          }
          if (lk === 'ch3oh' && (b.ch3ohInL || 0) < amt) {
            ok = false
            break
          }
        }
      }
      if (ok && rule.solidInputs) {
        for (const [sk, cnt] of Object.entries(rule.solidInputs)) {
          const have = b.solids.filter((s) => s.type === sk).length
          if (have < cnt) {
            ok = false
            break
          }
        }
      }
      const availGas = (gk: string) => (b.gasesIn[gk] || 0) + (b.gasOutBuf[gk] || 0)
      if (ok && rule.gasInputs) {
        for (const [gk, amt] of Object.entries(rule.gasInputs)) {
          if (availGas(gk) < amt) {
            ok = false
            break
          }
        }
      }
      if (ok && rule.highCarbonOrLimitedO2) {
        const o2Now = availGas('o2')
        const coalNow = b.solids.filter((s) => s.type === 'coal').length
        const isLimitedO2 = o2Now < 1020
        const isHighCarbon = coalNow >= 2 && b.chamberTemp >= 650
        if (!isLimitedO2 && !isHighCarbon) ok = false
      }
      if (ok && rule.maxGasIn) {
        for (const [gk, maxAmt] of Object.entries(rule.maxGasIn)) {
          if (availGas(gk) >= maxAmt) {
            ok = false
            break
          }
        }
      }
      if (ok) {
        // Check if output species count exceeds usable output ports -> prompt player to add extension modules!
        const outSolidsList = rule.solidOutputs
          ? rule.solidOutputs
          : rule.primaryOutput
            ? [rule.primaryOutput]
            : []
        const needSolidKinds = new Set(outSolidsList).size
        const needGasKinds = rule.gasOutputs ? Object.keys(rule.gasOutputs).length : 0
        if (needSolidKinds > openSolidPorts.length) {
          b.pendingRuleId = rule.id
          b.portWarn = `需 ${needSolidKinds} 个固出口（当前 ${openSolidPorts.length} 个），可在「🔌 接口」多开固出口或拼接扩展腔体`
          continue
        }
        if (needGasKinds > 0 && openGasPorts.length === 0) {
          b.pendingRuleId = rule.id
          b.portWarn = '反应产气但无可用气出口，请配置流出端口或「➕ 扩展腔体」'
          continue
        }
        // Consume reactants (gases drawn from gasesIn first, then gasOutBuf for in-chamber chaining)
        if (rule.liquidInputs && rule.liquidInputs.water) {
          b.waterInL = Math.max(0, (b.waterInL || 0) - rule.liquidInputs.water)
        }
        if (rule.liquidInputs && rule.liquidInputs.ch3oh) {
          b.ch3ohInL = Math.max(0, (b.ch3ohInL || 0) - rule.liquidInputs.ch3oh)
        }
        if (rule.solidInputs) {
          for (const [sk, cnt] of Object.entries(rule.solidInputs)) {
            let rem = cnt
            for (let i = 0; i < b.solids.length && rem > 0;) {
              if (b.solids[i]?.type === sk) {
                b.solids.splice(i, 1)
                rem--
              } else i++
            }
          }
        }
        if (rule.gasInputs) {
          for (const [gk, amt] of Object.entries(rule.gasInputs)) {
            let need = amt
            const preferOutBuf = gasBlocked || !canExportGasViaPorts(gk)
            if (preferOutBuf) {
              const fromOut = Math.min(b.gasOutBuf[gk] || 0, need)
              if (fromOut > 0) {
                b.gasOutBuf[gk] = Math.max(0, (b.gasOutBuf[gk] || 0) - fromOut)
                if (b.gasOutBuf[gk] < 0.005) delete b.gasOutBuf[gk]
                need -= fromOut
              }
              if (need > 0 && (b.gasesIn[gk] || 0) > 0) {
                b.gasesIn[gk] = Math.max(0, (b.gasesIn[gk] ?? 0) - need)
                if (b.gasesIn[gk] < 0.005) delete b.gasesIn[gk]
              }
            } else {
              const fromIn = Math.min(b.gasesIn[gk] || 0, need)
              b.gasesIn[gk] = Math.max(0, (b.gasesIn[gk] || 0) - fromIn)
              if (b.gasesIn[gk] < 0.005) delete b.gasesIn[gk]
              need -= fromIn
              if (need > 0 && (b.gasOutBuf[gk] || 0) > 0) {
                b.gasOutBuf[gk] = Math.max(0, (b.gasOutBuf[gk] ?? 0) - need)
                if (b.gasOutBuf[gk] < 0.005) delete b.gasOutBuf[gk]
              }
            }
          }
        }
        b.activeRuleId = rule.id
        b.lastRuleId = rule.id
        b.progress = 0
        break
      }
    }
  }

  // 5. Reaction kinetics & enthalpy feedback (runs on chamber temperature even without electricity!)
  let working = false
  if (b.activeRuleId) {
    const rule = CHEMICAL_REACTIONS[b.activeRuleId]
    if (rule) {
      working = true
      const prevProg = Math.min(1, Math.max(0, b.progress || 0))
      const nextProg = Math.min(1, prevProg + (dt * cStats.speedMult) / (rule.duration || SMELT_TIME))
      const dProg = Math.max(0, nextProg - prevProg)
      b.progress = nextProg
      if (dProg > 0) {
        if (rule.deltaTempC) {
          b.chamberTemp = Math.max(AMBIENT_TEMP, Math.min(3200, b.chamberTemp + rule.deltaTempC * dProg))
        }
        if (rule.gasOutputs) {
          for (const [gk, gAmt] of Object.entries(rule.gasOutputs)) {
            b.gasOutBuf[gk] = (b.gasOutBuf[gk] || 0) + gAmt * dProg
          }
          b.gasOutTemp = b.chamberTemp
        }
        if (rule.liquidOutputs) {
          if (!b.liqOutBuf) b.liqOutBuf = {}
          for (const [lk, lAmt] of Object.entries(rule.liquidOutputs)) {
            b.liqOutBuf[lk] = (b.liqOutBuf[lk] || 0) + lAmt * dProg
          }
          b.gasOutTemp = b.chamberTemp
        }
      }
      if (b.progress >= 1) {
        const outSolidsList = rule.solidOutputs
          ? rule.solidOutputs
          : rule.primaryOutput
            ? [rule.primaryOutput]
            : []
        for (const outKey of outSolidsList) {
          const evOut = evalSolidEntity({ type: outKey })
          let outTemp = b.chamberTemp
          if (evOut && typeof evOut.meltC === 'number' && outTemp > evOut.meltC - 15) {
            outTemp = Math.max(AMBIENT_TEMP, Math.min(outTemp, evOut.meltC - 15))
          }
          b.outputQueue.push({ type: outKey, temp: outTemp })
        }
        b.activeRuleId = null
        b.progress = 0
      }
    } else {
      b.activeRuleId = null
    }
  }

  if (b.outputQueue.length > 0 && openSolidPorts.length > 0) {
    // v40 2-Pass Whitelist Routing across all open solid output ports
    const claimedSolids = new Set<string>()
    for (const p of openSolidPorts) {
      for (const k of p.filter) claimedSolids.add(k)
    }
    const fltSolidPorts = openSolidPorts.filter((p) => p.filter.length > 0)
    const rrS = (b.solidPortRR || 0) % Math.max(1, fltSolidPorts.length)
    let anyFltSolidSent = false
    for (let i = 0; i < fltSolidPorts.length && b.outputQueue.length > 0; i++) {
      const p = requiredAt(fltSolidPorts, (rrS + i) % fltSolidPorts.length)
      const pickIdx = b.outputQueue.findIndex((it) => p.filter.includes(it.type))
      if (pickIdx >= 0) {
        const itemObj = requiredAt(b.outputQueue, pickIdx)
        if (
          tryInsertItem(
            game,
            p.sx,
            p.sy,
            itemObj.type,
            p.d,
            itemObj.temp ?? b.chamberTemp,
            itemObj.mat || null,
          )
        ) {
          b.outputQueue.splice(pickIdx, 1)
          anyFltSolidSent = true
        }
      }
    }
    if (anyFltSolidSent && fltSolidPorts.length > 1) b.solidPortRR = (rrS + 1) % fltSolidPorts.length
    const autoSolidPorts = openSolidPorts.filter((p) => p.filter.length === 0)
    if (autoSolidPorts.length > 0 && b.outputQueue.length > 0) {
      const unclaimedKinds = [
        ...new Set(b.outputQueue.map((it) => it.type).filter((t) => !claimedSolids.has(t))),
      ]
      for (let aIdx = 0; aIdx < autoSolidPorts.length && b.outputQueue.length > 0; aIdx++) {
        const p = requiredAt(autoSolidPorts, aIdx)
        let pickIdx = -1
        if (unclaimedKinds.length > 0) {
          const prefKind = unclaimedKinds[aIdx % unclaimedKinds.length]
          pickIdx = b.outputQueue.findIndex((it) => it.type === prefKind)
          if (pickIdx < 0) pickIdx = b.outputQueue.findIndex((it) => !claimedSolids.has(it.type))
        }
        if (pickIdx >= 0) {
          const itemObj = requiredAt(b.outputQueue, pickIdx)
          if (
            tryInsertItem(
              game,
              p.sx,
              p.sy,
              itemObj.type,
              p.d,
              itemObj.temp ?? b.chamberTemp,
              itemObj.mat || null,
            )
          ) {
            b.outputQueue.splice(pickIdx, 1)
          }
        }
      }
    }
  }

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

  const tag = b.portWarn
    ? '接口不足(需扩腔)'
    : working
      ? '反应中'
      : b.combustingNow
        ? '煤炭氧化中'
        : b.gasifyingNow
          ? '碳床气化中'
          : b.boilingNow
            ? '沸腾产汽中'
            : superheating
              ? '气体加热中'
              : outQueueFull
                ? '固口堵塞'
                : gasBlocked
                  ? '气口堵塞'
                  : !isFurnace && targetT > 0 && !b.powered
                    ? '未供电'
                    : !isFurnace && targetT > 0 && pFactor <= 0
                      ? '电网停电'
                      : heating
                        ? isFurnace
                          ? '燃煤升温'
                          : '升温中'
                        : isFurnace
                          ? b.burnEnabled === false
                            ? '点火关闭'
                            : b.chamberTemp >= 950
                              ? '高温恒温'
                              : '待加煤炭'
                          : targetT === 0
                            ? '加热关闭'
                            : '恒温待料'
  recordBuildingWork(
    b,
    dt,
    working || b.boilingNow || b.gasifyingNow || b.combustingNow || superheating || (isFurnace && heating),
    tag,
  )
}
