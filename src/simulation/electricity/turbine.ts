import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { filterTankPortFluidMap } from '@/buildings/ports'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY, TURBINE_MAX_KW } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { hasPerk } from '@/progression/contracts'
import {
  ensureFluidsMap,
  getFluidMapKind,
  getFluidPhasePoints,
  getFluidTotal,
  getPressureTier,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { getDirectIntakeProxy, pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, inBounds } from '@/world/grid'

export function stepTurbine(game: GameState, x: number, y: number, b: Building<'turbine'>, dt: number) {
  let regulatorPowerChanged = false
  const inDir = (b.dir + 2) % 4
  const ox = x + DX[b.dir],
    oy = y + DY[b.dir]
  const prevKW = Math.round(b.genKW || 0)
  let working = false
  let newKW = 0
  let tag = '等待高温/高压气体'
  if (inBounds(ox, oy) || !inBounds(ox, oy)) {
    const _srcRes = resolveFluidSourceAcrossBridge(game, x, y, inDir)
    const rawSrc = _srcRes ? _srcRes.b : null
    const src = rawSrc && isContainer(rawSrc) ? rawSrc : getDirectIntakeProxy(b)
    const dst = inBounds(ox, oy) ? getBuildingAt(game, ox, oy) : null
    if (src) {
      if (!src.isDirect) syncLegacyFluidFields(src)
      const pullMap =
        !src.isDirect && _srcRes && isTankBuilding(src)
          ? filterTankPortFluidMap(
              game,
              _srcRes.x,
              _srcRes.y,
              src,
              _srcRes.portObj,
              (inDir + 2) % 4,
              src.fluids,
            )
          : src.fluids
      const sTot = getFluidTotal(pullMap)
      const sKind = getFluidMapKind(pullMap)
      const inTemp = src.temp ?? AMBIENT_TEMP
      const inPress = src.pressure || 0
      b.lastInTemp = inTemp
      b.lastInPress = inPress
      if (sTot > 0.1 && sKind === 'gas' && (inTemp >= 110 || inPress >= 0.4)) {
        const takeRate = Math.min(sTot * 0.55, 1100 * dt)
        // Multi-stage friendly expansion: retains part of enthalpy/pressure when chaining into another turbine
        const outTemp = Math.max(45, inTemp * 0.45 + 25)
        const outPress = Math.max(0.2, inPress * 0.45)
        const dT = Math.max(0, inTemp - outTemp)
        let moved: number
        if (!dst) {
          // Open-air exhaust when nothing is connected in front
          moved = takeRate
        } else if (dst.type === 'vent') {
          moved = takeRate
          dst.venting = true
          dst.ventRate = (dst.ventRate || 0) + (dt > 1e-5 ? moved / dt : 0)
        } else {
          const isPureSteam = (pullMap.steam || 0) >= sTot * 0.92
          const dstBoilC = getFluidPhasePoints('water', isContainer(dst) ? dst.pressure || 0 : 0).boilC
          const dstCanLiq =
            (isContainer(dst) &&
              getPressureTier(dst.type) === 'low' &&
              (!getFluidMapKind(ensureFluidsMap(dst)) || getFluidMapKind(dst.fluids) === 'liquid')) ||
            dst.type === 'electrolyzer' ||
            dst.type === 'hydro_turbine' ||
            dst.type === 'steam_trap'
          if (isPureSteam && outTemp < dstBoilC && dstCanLiq) {
            const waterL = takeRate * 0.000736
            const movedL = pushFluidToTarget(
              game,
              ox,
              oy,
              b.dir,
              { water: waterL },
              waterL,
              outTemp,
              'low',
              outPress,
            )
            moved = movedL / 0.000736
          } else {
            moved = pushFluidToTarget(game, ox, oy, b.dir, pullMap, takeRate, outTemp, 'low', outPress)
          }
        }
        if (moved > 1e-4) {
          let volCp = 0
          for (const [fk, fv] of Object.entries(pullMap)) {
            if (fv > 0 && FLUIDS[fk]) {
              const rhoGperSL = (FLUIDS[fk].density || 0.001) * 1000
              volCp += (fv / sTot) * rhoGperSL * (FLUIDS[fk].cp || 1.2)
            }
          }
          if (volCp <= 0.05) volCp = 1.2
          const frac = Math.min(1, moved / sTot)
          for (const [k, amount] of Object.entries(pullMap)) {
            src.fluids[k] = Math.max(0, (src.fluids[k] || 0) - amount * frac)
            if (src.fluids[k] < 0.005) delete src.fluids[k]
          }
          if (!src.isDirect) syncLegacyFluidFields(src)
          working = true
          const flowSLs = dt > 1e-5 ? moved / dt : 0
          b.lastInTemp = inTemp
          b.lastInPress = inPress
          b.lastFlowSLs = flowSLs
          const thermalKW = flowSLs * volCp * dT * 0.0006
          const pressKW = flowSLs * inPress * 0.002
          b.lastThermalKW = +thermalKW.toFixed(1)
          b.lastPressKW = +pressKW.toFixed(1)
          const tPerkMult = hasPerk(game, 'turbine_impeller') ? 1.25 : 1.0
          newKW = Math.min(
            Math.round(TURBINE_MAX_KW * tPerkMult),
            Math.max(2, Math.round((thermalKW + pressKW) * tPerkMult)),
          )
          tag = `发电中 +${newKW}kW`
        } else if (dst) {
          tag = '排气侧已满/类型不符'
        }
      } else if (sKind && sKind !== 'gas') {
        tag = '仅支持气体驱动'
      } else if (sTot > 0.1 && sKind === 'gas') {
        // Passive pass-through for spent/cold gas so downstream turbines never clog and deadlock upstream!
        const passRate = Math.min(sTot * 0.6, 1100 * dt)
        let passed: number
        if (!dst || dst.type === 'vent') {
          passed = passRate
          if (dst && dst.type === 'vent') {
            dst.venting = true
            dst.ventRate = (dst.ventRate || 0) + (dt > 1e-5 ? passed / dt : 0)
          }
        } else {
          passed = pushFluidToTarget(
            game,
            ox,
            oy,
            b.dir,
            src.fluids,
            passRate,
            inTemp,
            'low',
            Math.max(0.1, inPress * 0.8),
          )
        }
        if (passed > 1e-4) {
          const frac = Math.min(1, passed / sTot)
          for (const [k, amount] of Object.entries(src.fluids)) {
            const left = amount - amount * frac
            if (left < 0.005) delete src.fluids[k]
            else src.fluids[k] = left
          }
          if (!src.isDirect) syncLegacyFluidFields(src)
        }
        tag = `低温/低压过流 (${Math.round(inTemp)}°C)`
      }
    } else {
      tag = '后方需接供气管道或设备'
    }
  }
  // Rotor flywheel inertia: smooth spin-up & coast-down to prevent power flickering
  const curSmoothT = typeof b.smoothKW === 'number' ? b.smoothKW : prevKW
  const alphaT = newKW >= curSmoothT ? Math.min(1, 5.5 * dt) : Math.min(1, 1.4 * dt)
  b.smoothKW = curSmoothT + (newKW - curSmoothT) * alphaT
  const finalKW = b.smoothKW < 0.8 ? 0 : Math.round(b.smoothKW)
  if (!working) {
    b.lastFlowSLs = 0
    b.lastThermalKW = 0
    b.lastPressKW = 0
  }
  b.genKW = finalKW
  b.rotorSpeed = Math.min(1, finalKW / Math.max(1, TURBINE_MAX_KW))
  if (finalKW !== prevKW) regulatorPowerChanged = true
  const finalTag = working ? `发电中 +${finalKW}kW` : finalKW > 0 ? `惯性续转 +${finalKW}kW` : tag
  recordBuildingWork(b, dt, working || finalKW > 0, finalTag)
  return regulatorPowerChanged
}
