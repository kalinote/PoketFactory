import { generateFromWork } from './energy'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { filterTankPortFluidMap } from '@/buildings/ports'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY, HYDRO_MAX_KW } from '@/data/balance'
import { hasPerk } from '@/progression/contracts'
import { getFluidMapKind, getFluidTotal, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { getDirectIntakeProxy, pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { returnWater } from '../environment/media'
import { getBuildingAt, getObstacle, inBounds } from '@/world/grid'

export function stepHydro(game: GameState, x: number, y: number, b: Building<'hydro_turbine'>, dt: number) {
  let regulatorPowerChanged = false
  // Hydraulic pressure kinetic energy -> electrical power (liquid water only)
  const inDir = (b.dir + 2) % 4
  const ox = x + DX[b.dir],
    oy = y + DY[b.dir]
  const prevKW = Math.round(b.genKW || 0)
  let working = false
  let newKW = 0
  let tag = '等待高压水流'
  {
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
      const inPress = src.pressure || 0
      const outPress = dst && isContainer(dst) ? dst.pressure || 0 : 0
      const dP = Math.max(0, inPress - outPress)
      b.lastInPress = inPress
      if (sTot > 0.1 && sKind === 'liquid' && (pullMap.water || 0) > 0.1 && dP >= 0.25) {
        const takeL = Math.min((pullMap.water ?? 0) * 0.65, 38 * dt)
        let movedL: number
        if (!dst || dst.type === 'vent' || (inBounds(ox, oy) && getObstacle(game, ox, oy) === 'water')) {
          movedL = takeL
          returnWater(game, ox, oy, { water: takeL }, takeL, src.temp ?? AMBIENT_TEMP)
        } else {
          movedL = pushFluidToTarget(
            game,
            ox,
            oy,
            b.dir,
            { water: takeL },
            takeL,
            src.temp ?? AMBIENT_TEMP,
            'low',
            Math.max(0.2, inPress * 0.45),
          )
        }
        if (movedL > 1e-4) {
          src.fluids.water = Math.max(0, (src.fluids.water ?? 0) - movedL)
          if (src.fluids.water < 0.005) delete src.fluids.water
          if (!src.isDirect) syncLegacyFluidFields(src)
          working = true
          const flowLS = dt > 1e-5 ? movedL / dt : 0
          b.lastFlowLS = flowLS
          const hPerkMult = hasPerk(game, 'turbine_impeller') ? 1.25 : 1.0
          newKW = Math.min(
            Math.round(HYDRO_MAX_KW * hPerkMult),
            Math.max(2, Math.round(flowLS * dP * 0.26 * hPerkMult)),
          )
          tag = `水力发电 +${newKW}kW`
        } else if (dst) {
          tag = '排水侧已满/类型不符'
        }
      } else if (sKind && sKind !== 'liquid') {
        tag = '仅支持液态水驱动'
      } else if (sTot > 0.1 && sKind === 'liquid' && (pullMap.water || 0) > 0.1) {
        const passL = Math.min((pullMap.water ?? 0) * 0.65, 38 * dt)
        let passedL: number
        if (!dst || dst.type === 'vent' || (inBounds(ox, oy) && getObstacle(game, ox, oy) === 'water')) {
          passedL = passL
          returnWater(game, ox, oy, { water: passL }, passL, src.temp ?? AMBIENT_TEMP)
        } else {
          passedL = pushFluidToTarget(
            game,
            ox,
            oy,
            b.dir,
            { water: passL },
            passL,
            src.temp ?? AMBIENT_TEMP,
            'low',
            Math.max(0.1, inPress * 0.8),
          )
        }
        if (passedL > 1e-4) {
          src.fluids.water = Math.max(0, (src.fluids.water ?? 0) - passedL)
          if (src.fluids.water < 0.005) delete src.fluids.water
          if (!src.isDirect) syncLegacyFluidFields(src)
        }
        tag = `低压过流 (${dP.toFixed(1)}bar)`
      }
    } else {
      tag = '后方需接进水管或水源设备'
    }
  }
  // Hydraulic rotor flywheel inertia: smooth spin-up & coast-down
  const curSmoothH = typeof b.smoothKW === 'number' ? b.smoothKW : prevKW
  const alphaH = newKW >= curSmoothH ? Math.min(1, 5.5 * dt) : Math.min(1, 1.5 * dt)
  b.smoothKW = curSmoothH + (newKW - curSmoothH) * alphaH
  const finalHKW = b.smoothKW < 0.8 ? 0 : Math.round(b.smoothKW)
  generateFromWork(game, x, y, b, dt, finalHKW)
  b.rotorSpeed = Math.min(1, finalHKW / Math.max(1, HYDRO_MAX_KW))
  if (finalHKW !== prevKW) regulatorPowerChanged = true
  const finalHTag = working ? `水力发电 +${finalHKW}kW` : finalHKW > 0 ? `惯性续转 +${finalHKW}kW` : tag
  recordBuildingWork(b, dt, working || finalHKW > 0, finalHTag)
  return regulatorPowerChanged
}
