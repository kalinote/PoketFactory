import { isIncomingBeltAt } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { getPortFilterList } from '@/buildings/ports'
import { refreshTankLimits } from '@/buildings/tanks'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import type { Container, Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, COLS, DX, DY, P_ATM_BAR, ROWS, SMELT_TIME } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { CHEMICAL_REACTIONS, EMERGENT_RULES } from '@/data/reactions'
import { hasPerk } from '@/progression/contracts'
import { tryRemeltComposedSolids } from '@/simulation/chemistry/remelt'
import { coolAndEmitEnvHeat } from '@/simulation/environment/temperature'
import { canFluidConnect } from '@/simulation/fluid/connections'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import {
  applyPressureThermalEffect,
  ensureFluidsMap,
  getFluidCap,
  getFluidMapKind,
  getFluidMatterState,
  getFluidPhasePoints,
  getGasCapSL,
  getGasTotal,
  getLiquidTotal,
  getMaxBarForType,
  getPressureTier,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { getBuildingAt, inBounds } from '@/world/grid'

export function updatePressure(game: GameState, dt: number) {
  // Pass 1: Compute baseline hydrostatic (liquid) or ideal-gas (gas) pressure & ambient thermal drift
  const prevPressures = new Map<Container, number>()
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b) continue
      if (b.type === 'vent') {
        b.venting = false
        b.ventRate = 0
      }
      if (!isContainer(b)) continue
      prevPressures.set(b, b.pressure || 0)
      const tot = syncLegacyFluidFields(b)
      const isTankCell = isTankBuilding(b)
      const hasSolidsTank =
        isTankCell && ((b.solids && b.solids.length > 0) || (b.outputQueue && b.outputQueue.length > 0))
      if (isTankCell) {
        if (!Array.isArray(b.solids)) b.solids = []
        if (!Array.isArray(b.outputQueue)) b.outputQueue = []
        const tSt = refreshTankLimits(game, x, y, b)
        const capL = tSt.capL
        const maxBar = tSt.maxBar
        b.temp = coolAndEmitEnvHeat(game, x, y, b.temp ?? AMBIENT_TEMP, dt, 0.015 * tSt.coolMult, 0.25)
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
            const boilL = Math.min(fMap.water ?? 0, 0.42 * superheat * dt, roomSL / 1358.7)
            if (boilL > 1e-5) {
              fMap.water = Math.max(0, (fMap.water ?? 0) - boilL)
              if (fMap.water < 0.005) delete fMap.water
              fMap.steam = (fMap.steam || 0) + boilL * 1358.7
              b.temp = Math.max(waterBoilC, b.temp - boilL * 32)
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
          )
          if (condSL > 0.05) {
            fMap.steam = Math.max(0, (fMap.steam ?? 0) - condSL)
            if (fMap.steam < 0.005) delete fMap.steam
            fMap.water = (fMap.water || 0) + condSL * 0.000736
            b.temp = Math.min(waterBoilC - 1.5, b.temp + condSL * 0.000736 * 22)
            liqL = getLiquidTotal(fMap)
            gasSL = getGasTotal(fMap)
          }
        }

        // B2. Emergent remelting of composed cast solids (e.g. ice gears or alloy gears inside heated tank!)
        tryRemeltComposedSolids(b, fMap, b.temp ?? AMBIENT_TEMP)

        // C. Emergent chemical reactions inside tank (triggered purely by T, P, reactants)
        const tankOutFull = b.outputQueue.length >= 6
        if (!b.activeRuleId && !tankOutFull && (b.solids.length > 0 || gasSL > 1 || liqL > 0.01)) {
          for (const rule of EMERGENT_RULES) {
            if (rule.id === 'water_vaporization') continue
            const reqTemp = rule.useBoilPoint
              ? getFluidPhasePoints(rule.useBoilPoint, b.pressure || 0).boilC
              : rule.minTempC
            if ((b.temp ?? AMBIENT_TEMP) + 0.5 < reqTemp) continue
            if (rule.minPressBar && (b.pressure || 0) + 0.05 < rule.minPressBar) continue
            let ok = true
            if (rule.liquidInputs) {
              for (const [lk, amt] of Object.entries(rule.liquidInputs)) {
                if ((fMap[lk] || 0) < amt) {
                  ok = false
                  break
                }
              }
            }
            if (ok && rule.solidInputs) {
              for (const [sk, cnt] of Object.entries(rule.solidInputs)) {
                if (b.solids.filter((s) => s.type === sk).length < cnt) {
                  ok = false
                  break
                }
              }
            }
            if (ok && rule.gasInputs) {
              for (const [gk, amt] of Object.entries(rule.gasInputs)) {
                if ((fMap[gk] || 0) < amt) {
                  ok = false
                  break
                }
              }
            }
            if (ok && rule.highCarbonOrLimitedO2) {
              const o2Now = fMap.o2 || 0
              const coalNow = b.solids.filter((s) => s.type === 'coal').length
              if (!(o2Now < 1020) && !(coalNow >= 2 && b.temp >= 650)) ok = false
            }
            if (ok && rule.maxGasIn) {
              for (const [gk, maxAmt] of Object.entries(rule.maxGasIn)) {
                if ((fMap[gk] || 0) >= maxAmt) {
                  ok = false
                  break
                }
              }
            }
            if (ok) {
              if (rule.liquidInputs) {
                for (const [lk, amt] of Object.entries(rule.liquidInputs)) {
                  fMap[lk] = Math.max(0, (fMap[lk] || 0) - amt)
                  if ((fMap[lk] ?? 0) < 0.005) delete fMap[lk]
                }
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
                  fMap[gk] = Math.max(0, (fMap[gk] || 0) - amt)
                  if ((fMap[gk] ?? 0) < 0.005) delete fMap[gk]
                }
              }
              b.activeRuleId = rule.id
              b.lastRuleId = rule.id
              b.progress = 0
              break
            }
          }
        }
        if (b.activeRuleId) {
          const rule = CHEMICAL_REACTIONS[b.activeRuleId]
          if (rule) {
            const prevProg = Math.min(1, Math.max(0, b.progress || 0))
            const nextProg = Math.min(1, prevProg + (dt * tSt.speedMult) / (rule.duration || SMELT_TIME))
            const dProg = Math.max(0, nextProg - prevProg)
            b.progress = nextProg
            if (dProg > 0) {
              if (rule.deltaTempC) {
                b.temp = Math.max(
                  AMBIENT_TEMP,
                  Math.min(1600, (b.temp ?? AMBIENT_TEMP) + rule.deltaTempC * dProg),
                )
              }
              if (rule.gasOutputs) {
                for (const [gk, gAmt] of Object.entries(rule.gasOutputs)) {
                  fMap[gk] = (fMap[gk] || 0) + gAmt * dProg
                }
              }
              if (rule.liquidOutputs) {
                for (const [lk, lAmt] of Object.entries(rule.liquidOutputs)) {
                  fMap[lk] = (fMap[lk] || 0) + lAmt * dProg
                }
              }
            }
            if (b.progress >= 1) {
              const outSolidsList = rule.solidOutputs
                ? rule.solidOutputs
                : rule.primaryOutput
                  ? [rule.primaryOutput]
                  : []
              for (const outKey of outSolidsList) {
                b.outputQueue.push({ type: outKey, temp: b.temp })
              }
              b.activeRuleId = null
              b.progress = 0
            }
          } else {
            b.activeRuleId = null
          }
        }
        // Auto-drain any non-reactant finished solid products accidentally sitting in b.solids (e.g. ingots) into outputQueue
        if (b.solids.length > 0 && b.outputQueue.length < 6) {
          for (let si = 0; si < b.solids.length && b.outputQueue.length < 6;) {
            const st = requiredAt(b.solids, si).type
            if (
              st === 'iron_ingot' ||
              st === 'copper_ingot' ||
              st === 'gear' ||
              st === 'circuit' ||
              st === 'core'
            ) {
              b.outputQueue.push(...b.solids.splice(si, 1))
            } else {
              si++
            }
          }
        }
        // Push solid reaction products out ONLY via bottom (底) open ports, never via top (顶)/closed (关) ports or backwards onto incoming belts!
        if (b.outputQueue.length > 0) {
          const tankCluster = [{ x, y, obj: b }, ...tSt.exts.map((e) => ({ x: e.x, y: e.y, obj: e.b }))]
          const botPorts = []
          const claimedTankSolids = new Set<string>()
          for (const tc of tankCluster) {
            for (const d of DIRECTIONS) {
              if (isPortClosed(tc.obj, d)) continue
              if (((tc.obj.topPortMask || 0) & (1 << d)) !== 0) continue
              const nx = tc.x + DX[d],
                ny = tc.y + DY[d]
              if (!inBounds(nx, ny)) continue
              const nb = getBuildingAt(game, nx, ny)
              if (nb && (isTankBuilding(nb) || nb.type === 'tank_ext')) continue
              if (isIncomingBeltAt(game, nx, ny, d)) continue
              const flt = getPortFilterList(tc.obj, d).filter((k) => !!ITEMS[k])
              for (const k of flt) claimedTankSolids.add(k)
              botPorts.push({ nx, ny, d, filter: flt })
            }
          }
          for (const p of botPorts) {
            if (b.outputQueue.length === 0 || p.filter.length === 0) continue
            const pickIdx = b.outputQueue.findIndex((it) => p.filter.includes(it.type))
            if (pickIdx >= 0) {
              const itemObj = requiredAt(b.outputQueue, pickIdx)
              if (
                tryInsertItem(
                  game,
                  p.nx,
                  p.ny,
                  itemObj.type,
                  p.d,
                  itemObj.temp ?? b.temp,
                  itemObj.mat || null,
                )
              ) {
                b.outputQueue.splice(pickIdx, 1)
              }
            }
          }
          for (const p of botPorts) {
            if (b.outputQueue.length === 0 || p.filter.length > 0) continue
            const pickIdx = b.outputQueue.findIndex((it) => !claimedTankSolids.has(it.type))
            if (pickIdx >= 0) {
              const itemObj = requiredAt(b.outputQueue, pickIdx)
              if (
                tryInsertItem(
                  game,
                  p.nx,
                  p.ny,
                  itemObj.type,
                  p.d,
                  itemObj.temp ?? b.temp,
                  itemObj.mat || null,
                )
              ) {
                b.outputQueue.splice(pickIdx, 1)
              }
            }
          }
        }

        // D. Slow gas diffusion mixing (accelerated by 搅拌反应区 modules)
        const gasSpeciesCnt = Object.entries(fMap).filter(
          ([k, v]) =>
            v > 0.05 &&
            FLUIDS[k] &&
            FLUIDS[k].kind === 'gas' &&
            getFluidMatterState(k, b.temp ?? AMBIENT_TEMP, b.pressure || 0).id !== 'liquid',
        ).length
        if (gasSpeciesCnt >= 2) {
          b.gasMix = Math.min(1, (b.gasMix || 0) + 0.04 * tSt.mixMult * dt)
        } else {
          b.gasMix = 0
        }

        // E. Recompute separate headspace gas pressure & liquid hydrostatic head
        syncLegacyFluidFields(b)
        liqL = getLiquidTotal(fMap)
        gasSL = getGasTotal(fMap)
        const hsL = Math.max(80, capL - liqL)
        const tK2 = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15)
        const gasGauge = gasSL > 0.05 ? Math.max(0, (gasSL / hsL) * (tK2 / 298.15) - P_ATM_BAR) : 0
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
        continue
      }

      if (tot < 0.005) {
        b.fluids = {}
        b.volL = 0
        b.fluidType = null
        b.pressure = 0
      } else {
        let kind = getFluidMapKind(b.fluids)
        const isTank = false
        b.temp = coolAndEmitEnvHeat(
          game,
          x,
          y,
          b.temp,
          dt,
          b.type === 'insulated_pipe' ? 0.0025 : hasPerk(game, 'hx_fins') ? 0.0225 : 0.045,
          b.type === 'insulated_pipe' ? 0.02 : 0.18,
        )

        // Spontaneous in-pipe / in-tank phase change (zero mass loss!)
        const waterBoilC = getFluidPhasePoints('water', b.pressure || 0).boilC
        if (kind === 'liquid' && (b.fluids.water || 0) >= tot * 0.99 && b.temp >= waterBoilC + 1.5) {
          const needSL = (b.fluids.water || 0) * 1358.7
          const gasCap = getGasCapSL(b.type)
          if (needSL <= gasCap) {
            // Fits completely as steam in this container -> exact mass-conserved full boil
            b.fluids = { steam: needSL }
            b.temp = Math.max(waterBoilC + 4, b.temp - 25)
            syncLegacyFluidFields(b)
            kind = 'gas'
            b.lastPhaseEvent = '汽化'
          } else {
            // Progressive boiling: vaporize only what fits into adjacent empty/gas low-P pipes (0% water lost)
            let boiledL = 0
            const maxBoilL = Math.min(b.fluids.water ?? 0, 0.45 * dt)
            for (const d of DIRECTIONS) {
              if (boiledL >= maxBoilL) break
              const nx = x + DX[d],
                ny = y + DY[d]
              if (!inBounds(nx, ny)) continue
              const nb = getBuildingAt(game, nx, ny)
              if (!nb || !isContainer(nb) || getPressureTier(nb.type) !== getPressureTier(b.type)) continue
              if (!canFluidConnect(x, y, b, nx, ny, nb, d)) continue
              const nbKind = getFluidMapKind(ensureFluidsMap(nb))
              if (nbKind && nbKind !== 'gas') continue
              const wantSL = (maxBoilL - boiledL) * 1358.7
              const movedSL = mixFluidMapInto(nb, { steam: wantSL }, wantSL, waterBoilC + 8)
              if (movedSL > 1e-4) {
                const usedL = movedSL / 1358.7
                b.fluids.water = Math.max(0, (b.fluids.water ?? 0) - usedL)
                boiledL += usedL
              }
            }
            if (boiledL > 1e-5) {
              b.temp = Math.max(waterBoilC, b.temp - boiledL * 35)
              b.lastPhaseEvent = '渐进汽化'
              syncLegacyFluidFields(b)
            }
          }
        } else if (kind === 'gas' && (b.fluids.steam || 0) >= tot * 0.98 && b.temp <= waterBoilC - 3.5) {
          // Spontaneous condensation inside pipe/tank back to liquid water (exact mass conservation)
          const waterL = Math.min(getFluidCap(b.type), Math.max(0.005, (b.fluids.steam || 0) * 0.000736))
          b.fluids = { water: waterL }
          b.temp = Math.min(waterBoilC - 2, b.temp + 16)
          syncLegacyFluidFields(b)
          kind = 'liquid'
          b.lastPhaseEvent = '冷凝'
        }

        const curTot = syncLegacyFluidFields(b)
        if (kind === 'gas') {
          // Ideal Gas Law: P_abs = (V_SL / V_geo) * (T_K / 298.15), P_gauge = max(0, P_abs - 1)
          const geoL = getFluidCap(b.type)
          const tK = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15)
          const pAbs = (curTot / geoL) * (tK / 298.15)
          const maxBar = getMaxBarForType(b.type)
          b.pressure = +Math.min(maxBar, Math.max(0.05, pAbs - 1.0)).toFixed(2)
        } else {
          const fill = Math.min(1, curTot / getFluidCap(b.type))
          b.pressure = +(fill * (isTank ? 2.2 : 1.5)).toFixed(2)
        }
      }
    }
  }

  return prevPressures
}

export function propagatePressure(game: GameState, pressureSeeds: Position[]) {
  // Pass 2b: Pascal hydrostatic pressure propagation for filled liquid lines
  let pHead = 0
  while (pHead < pressureSeeds.length) {
    const cur = requiredAt(pressureSeeds, pHead++)
    const a = getBuildingAt(game, cur.x, cur.y)
    if (!a || !isContainer(a) || getFluidMapKind(a.fluids) !== 'liquid') continue
    const aFill = a.volL / getFluidCap(a.type)
    if (aFill < 0.7) continue
    const flowLS = a.lastFlowLS || 0
    const dynLoss = flowLS > 0.05 ? Math.min(0.04, 0.0028 * flowLS) : 0
    const nextP = +(a.pressure - dynLoss).toFixed(3)
    if (nextP <= 0.05) continue

    for (const d of DIRECTIONS) {
      if (a.type === 'valve' && (!a.open || d !== a.dir)) continue
      const nx = cur.x + DX[d]
      const ny = cur.y + DY[d]
      if (!inBounds(nx, ny)) continue
      const nb = getBuildingAt(game, nx, ny)
      if (!nb || !isContainer(nb) || getFluidMapKind(nb.fluids) !== 'liquid') continue
      if (!canFluidConnect(cur.x, cur.y, a, nx, ny, nb, d)) continue
      if (nb.type === 'valve' && (!nb.open || d !== nb.dir)) continue
      const nbFill = nb.volL / getFluidCap(nb.type)
      if ((nb.type === 'tank' || nb.type === 'hp_tank') && nbFill < 0.98) continue
      if (nbFill >= 0.7 && nextP > nb.pressure + 0.005) {
        nb.pressure = nextP
        pressureSeeds.push({ x: nx, y: ny })
      }
    }
  }
}

export function applyPressureHeat(prevPressures: Map<Container, number>) {
  // Apply liquid isentropic thermal effect only (gas adiabatic compression/expansion is handled at compressor/regulator/turbine to prevent P<->T positive feedback)
  for (const [b, oldP] of prevPressures.entries()) {
    if (b.fluidType && b.volL > 0.01 && getFluidMapKind(b.fluids) === 'liquid') {
      b.temp = applyPressureThermalEffect(b.fluidType, b.temp, oldP, b.pressure)
    }
  }
}
