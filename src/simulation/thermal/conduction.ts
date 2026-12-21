import { getChamberHost } from '@/buildings/chambers'
import { resolveFluidSourceAcrossBridge, resolveThroughBridge } from '@/buildings/connections'
import { isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { filterTankPortFluidMap, isHxFluidOpen } from '@/buildings/ports'
import { getTankHost } from '@/buildings/tanks'
import { DIRECTIONS } from '@/core/directions'
import type { Building, Conduit, Located, Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import {
  AMBIENT_TEMP,
  DX,
  DY,
  HEAT_PIPE_AMBIENT_LOSS,
  HEAT_PIPE_CONDUCT_K,
  HEAT_PIPE_HOP_LOSS,
  HX_AIR_EXCHANGE_K,
  PIPE_CAP_L,
  VENT_RATE_SLS,
} from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { hasPerk } from '@/progression/contracts'
import { getPipeThermalFlowFactor } from '@/simulation/chemistry/remelt'
import {
  coolAndEmitEnvHeat,
  getEnvTemp,
  getEnvWindSpeed,
  getTileThermalCap,
} from '@/simulation/environment/temperature'
import {
  ensureFluidsMap,
  getFluidCap,
  getFluidMapKind,
  getFluidTotal,
  getGasCapSL,
  getPhaseSubMap,
  getPressureTier,
  getPrimaryFluidKey,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { inBounds } from '@/world/grid'

interface ThermalNode extends Position {
  id: number
  kind: 'hp' | 'hx' | 'smelter' | 'fluid' | 'cell' | 'caster'
  cap: number
  getT: () => number
  setT: (temp: number) => void
  fluxSum: number
  bestOutFlux: number
  bestOutDir: number
}

export function solveConduction(game: GameState, thermalConduits: Located<Conduit>[], dt: number) {
  // Solve high-efficiency thermal conduction network (heat_pipe + heat_exchanger)
  if (thermalConduits.length > 0) {
    const finMult = hasPerk(game, 'hx_fins') ? 1.4 : 1.0
    const nodeMap = new Map<Building, ThermalNode>()
    const edges = []
    const edgeKeys = new Set<string>()
    let nextNodeId = 1

    const getOrCreateThermalNode = (
      obj: Building,
      kind: ThermalNode['kind'],
      cap: number,
      getT: () => number,
      setT: (temp: number) => void,
      tileX: number,
      tileY: number,
    ) => {
      let n = nodeMap.get(obj)
      if (!n) {
        n = {
          id: nextNodeId++,
          kind,
          cap,
          getT,
          setT,
          x: tileX,
          y: tileY,
          fluxSum: 0,
          bestOutFlux: 0,
          bestOutDir: -1,
        }
        nodeMap.set(obj, n)
      }
      return n
    }

    const resolveThermalNodeForBuilding = (nx: number, ny: number, nb: Building | null) => {
      if (!nb) return null
      if (nb.type === 'heat_pipe') {
        return getOrCreateThermalNode(
          nb,
          'hp',
          85,
          () => (typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP),
          (v) => {
            nb.temp = v
          },
          nx,
          ny,
        )
      }
      if (nb.type === 'heat_exchanger') {
        const hxLiqVol = getFluidTotal(nb.fluids || {})
        return getOrCreateThermalNode(
          nb,
          'hx',
          180 + hxLiqVol * 35,
          () => (typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP),
          (v) => {
            nb.temp = v
          },
          nx,
          ny,
        )
      }
      if (isChamber(nb) || nb.type === 'chamber_ext') {
        const host = isChamber(nb) ? { b: nb, x: nx, y: ny } : getChamberHost(game, nx, ny)
        if (!host || !host.b) return null
        return getOrCreateThermalNode(
          host.b,
          'smelter',
          340,
          () => (typeof host.b.chamberTemp === 'number' ? host.b.chamberTemp : AMBIENT_TEMP),
          (v) => {
            host.b.chamberTemp = v
          },
          host.x,
          host.y,
        )
      }
      if (isTankBuilding(nb) || nb.type === 'tank_ext') {
        const host = isTankBuilding(nb) ? { b: nb, x: nx, y: ny } : getTankHost(game, nx, ny)
        if (!host || !host.b) return null
        const tb = host.b
        let cVal = 60
        if ((tb.volL || 0) > 0.05) {
          const pKey = getPrimaryFluidKey(tb.fluids) || 'water'
          const fDef = FLUIDS[pKey] || FLUIDS.water
          const massG = tb.volL * 1000 * fDef.density
          cVal = Math.max(40, Math.min(800, massG * (fDef.cp || 1.0) * 0.18))
        }
        return getOrCreateThermalNode(
          tb,
          'fluid',
          cVal,
          () => (typeof tb.temp === 'number' ? tb.temp : AMBIENT_TEMP),
          (v) => {
            tb.temp = v
          },
          host.x,
          host.y,
        )
      }
      if (isContainer(nb) && (nb.volL || 0) > 0.05) {
        const pKey = getPrimaryFluidKey(nb.fluids) || 'water'
        const fDef = FLUIDS[pKey] || FLUIDS.water
        const massG = nb.volL * 1000 * fDef.density
        const cVal = Math.max(40, Math.min(800, massG * (fDef.cp || 1.0) * 0.18))
        return getOrCreateThermalNode(
          nb,
          'fluid',
          cVal,
          () => (typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP),
          (v) => {
            nb.temp = v
          },
          nx,
          ny,
        )
      }
      if (nb.type === 'cell') {
        return getOrCreateThermalNode(
          nb,
          'cell',
          240,
          () => (typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP),
          (v) => {
            nb.temp = v
          },
          nx,
          ny,
        )
      }
      if (nb.type === 'caster') {
        return getOrCreateThermalNode(
          nb,
          'caster',
          260,
          () => (typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP),
          (v) => {
            nb.temp = v
          },
          nx,
          ny,
        )
      }
      return null
    }

    // 1. Register conduit nodes + build undirected conductive edges (across bridges too)
    for (const { x, y, b } of thermalConduits) {
      const selfNode = resolveThermalNodeForBuilding(x, y, b)
      if (!selfNode) continue
      // Surface ambient heat loss on heat_pipe (contributes to distance loss)
      if (b.type === 'heat_pipe') {
        b.temp = coolAndEmitEnvHeat(game, x, y, b.temp, dt, HEAT_PIPE_AMBIENT_LOSS, 0.22)
      } else if (b.type === 'heat_exchanger') {
        // 1a. Low-pressure fluid (liquid OR gas) flow-through equalization on open fluid sides
        const hxMap = ensureFluidsMap(b)
        for (const d of DIRECTIONS) {
          if (!isHxFluidOpen(b, d)) continue
          const res = resolveFluidSourceAcrossBridge(game, x, y, d)
          if (!res) continue
          const nb = res.b
          if (!nb) continue
          const opp = (d + 2) % 4
          if (isPortClosed(nb, opp)) continue
          if (nb.type === 'heat_exchanger' && !isHxFluidOpen(nb, opp)) continue
          const hxKind = getFluidMapKind(hxMap)
          const hxVol = getFluidTotal(hxMap)

          if (nb.type === 'caster' && opp !== nb.dir) {
            if (hxKind === 'liquid' && hxVol > 0.01) {
              const sent = pushFluidToTarget(
                game,
                res.x,
                res.y,
                d,
                hxMap,
                Math.min(hxVol, 6.0 * dt),
                b.temp ?? AMBIENT_TEMP,
                'low',
                1.2,
              )
              if (sent > 1e-5) {
                const fr = Math.min(1, sent / hxVol)
                for (const [k, amount] of Object.entries(hxMap)) {
                  hxMap[k] = Math.max(0, amount - amount * fr)
                  if (hxMap[k] < 0.005) delete hxMap[k]
                }
                syncLegacyFluidFields(b)
              }
            }
            continue
          }
          if (nb.type === 'vent' && hxKind === 'gas' && hxVol > 0.05) {
            const exh = Math.min(hxVol, VENT_RATE_SLS * dt)
            const fr = Math.min(1, exh / hxVol)
            for (const [k, amount] of Object.entries(hxMap)) {
              hxMap[k] = Math.max(0, amount - amount * fr)
              if (hxMap[k] < 0.005) delete hxMap[k]
            }
            nb.venting = true
            nb.ventRate = Math.max(nb.ventRate || 0, dt > 1e-5 ? exh / dt : 0)
            syncLegacyFluidFields(b)
            continue
          }
          const isLowContainer =
            (isContainer(nb) &&
              getPressureTier(nb.type) === 'low' &&
              (nb.type !== 'valve' || (nb.open && (d === nb.dir || d === (nb.dir + 2) % 4)))) ||
            nb.type === 'heat_exchanger'
          if (!isLowContainer) continue
          const nbMap = ensureFluidsMap(nb)
          const nbKind = getFluidMapKind(nbMap)
          if (hxKind && nbKind && hxKind !== nbKind) continue
          const flowKind = hxKind || nbKind
          if (!flowKind) continue
          const isGasFlow = flowKind === 'gas'
          const unitCp = isGasFlow ? 0.28 : 35
          const hxCapMax = isGasFlow ? getGasCapSL('pipe') : PIPE_CAP_L
          const nbCap =
            nb.type === 'heat_exchanger' ? hxCapMax : isGasFlow ? getGasCapSL(nb.type) : getFluidCap(nb.type)
          const nbVol = getFluidTotal(nbMap)
          const hxFill = hxVol / Math.max(1, hxCapMax)
          const nbFill = nbVol / Math.max(1, nbCap)
          const vRate = nb.type === 'valve' ? (nb.flowRate ?? 1.0) : 1.0
          const maxStep = (isGasFlow ? 900 : 6.0) * vRate * dt
          const pushMaxStep = isGasFlow ? maxStep : maxStep * getPipeThermalFlowFactor(b)
          const pullMaxStep = isGasFlow ? maxStep : maxStep * getPipeThermalFlowFactor(nb)
          const canPushToNb = nb.type !== 'valve' || nb.dir === d
          const canPullFromNb = nb.type !== 'valve' || nb.dir === opp
          const minVol = isGasFlow ? 0.05 : 0.01
          if (Math.abs(hxFill - nbFill) > 0.005) {
            if (canPushToNb && hxFill > nbFill && hxVol > minVol) {
              const eqVol = (hxVol + nbVol) * (hxCapMax / (hxCapMax + nbCap))
              const want = Math.min(hxVol - eqVol, nbCap - nbVol, pushMaxStep)
              if (want > 1e-4) {
                const fr = Math.min(1, want / hxVol)
                const nbOldT = typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP
                for (const [k, v] of Object.entries(hxMap)) {
                  const mv = v * fr
                  nbMap[k] = (nbMap[k] || 0) + mv
                  hxMap[k] = Math.max(0, v - mv)
                  if (hxMap[k] < 0.005) delete hxMap[k]
                }
                const nbNewTot = getFluidTotal(nbMap)
                if (nb.type === 'heat_exchanger') {
                  const cOld = 180 + nbVol * unitCp
                  nb.temp =
                    (cOld * nbOldT + want * unitCp * (b.temp ?? AMBIENT_TEMP)) / (cOld + want * unitCp)
                } else if (nbNewTot > 1e-5) {
                  nb.temp = (nbVol * nbOldT + want * (b.temp ?? AMBIENT_TEMP)) / nbNewTot
                }
                syncLegacyFluidFields(b)
                syncLegacyFluidFields(nb)
              }
            } else if (canPullFromNb && nbFill > hxFill && nbVol > minVol) {
              const filtNb = filterTankPortFluidMap(
                game,
                res.x,
                res.y,
                nb,
                res.portObj,
                opp,
                getPhaseSubMap(nbMap, flowKind),
              )
              const filtTot = getFluidTotal(filtNb)
              if (filtTot > minVol) {
                const eqVol = (hxVol + nbVol) * (hxCapMax / (hxCapMax + nbCap))
                const want = Math.min(eqVol - hxVol, hxCapMax - hxVol, filtTot, pullMaxStep)
                if (want > 1e-4) {
                  const fr = Math.min(1, want / filtTot)
                  const cOld = 180 + hxVol * unitCp
                  for (const [k, v] of Object.entries(filtNb)) {
                    const mv = v * fr
                    hxMap[k] = (hxMap[k] || 0) + mv
                    nbMap[k] = Math.max(0, (nbMap[k] || 0) - mv)
                    if (nbMap[k] < 0.005) delete nbMap[k]
                  }
                  b.temp =
                    (cOld * (b.temp ?? AMBIENT_TEMP) + want * unitCp * (nb.temp ?? AMBIENT_TEMP)) /
                    (cOld + want * unitCp)
                  syncLegacyFluidFields(b)
                  syncLegacyFluidFields(nb)
                }
              }
            }
          }
        }

        // 1b. High-efficiency air convection driven by local wind speed (exchanges internal fluid & core heat with outside air)
        const hxKindNow = getFluidMapKind(hxMap)
        const hxCap = 180 + getFluidTotal(hxMap) * (hxKindNow === 'gas' ? 0.28 : 35)
        const wb = getEnvWindSpeed(game, x, y)
        const hxWindMult = 1 + 2.2 * wb
        const tBefore = typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP
        const envT = getEnvTemp(game, x, y)
        const envCap = 120 * getTileThermalCap(game, x, y)
        const cEffEnv = (hxCap * envCap) / (hxCap + envCap)
        const qEnv = Math.min(
          cEffEnv * Math.abs(tBefore - envT) * 0.82,
          135 * finMult * hxWindMult * Math.abs(tBefore - envT) * dt,
        )
        if (qEnv > 1e-4) {
          const sgn = tBefore > envT ? 1 : -1
          b.temp = Math.max(-40, Math.min(3200, tBefore - sgn * (qEnv / hxCap)))
          if (inBounds(x, y) && game.world.envTempGrid[y]) {
            game.world.envTempGrid[y][x] = Math.max(-40, Math.min(2000, envT + sgn * (qEnv / envCap)))
          }
          selfNode.fluxSum += qEnv
        }
        // Direct convective exchange with ambient air (25°C), strongly accelerated by wind speed
        const tNow = typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP
        const airAlpha = 1 - Math.exp(-HX_AIR_EXCHANGE_K * finMult * hxWindMult * dt)
        const airDelta = (AMBIENT_TEMP - tNow) * airAlpha
        if (Math.abs(airDelta) > 1e-4) {
          b.temp = Math.max(-40, Math.min(3200, tNow + airDelta))
          selfNode.fluxSum += Math.abs(airDelta) * hxCap
        }
      }

      for (const d of DIRECTIONS) {
        // Both heat_pipe and heat_exchanger respect their closedMask
        if ((b.type === 'heat_pipe' || b.type === 'heat_exchanger') && isPortClosed(b, d)) continue
        const sx = x + DX[d],
          sy = y + DY[d]
        if (!inBounds(sx, sy)) continue
        const res = resolveThroughBridge(game, sx, sy, d)
        if (!res) continue
        const nb = res.b
        if (!nb) continue
        const opp = (d + 2) % 4
        if ((nb.type === 'heat_pipe' || nb.type === 'heat_exchanger') && isPortClosed(nb, opp)) continue
        const nbNode = resolveThermalNodeForBuilding(res.x, res.y, nb)
        if (!nbNode || nbNode === selfNode) continue
        const lo = Math.min(selfNode.id, nbNode.id)
        const hi = Math.max(selfNode.id, nbNode.id)
        const ek = `${lo}:${hi}`
        if (edgeKeys.has(ek)) continue
        edgeKeys.add(ek)
        const hasHP = selfNode.kind === 'hp' || nbNode.kind === 'hp'
        const bothHP = selfNode.kind === 'hp' && nbNode.kind === 'hp'
        const kCond = (bothHP ? HEAT_PIPE_CONDUCT_K : hasHP ? 225 : 165) * finMult
        edges.push({ a: selfNode, b: nbNode, dirAtoB: d, dirBtoA: opp, k: kCond, hasHP })
      }
    }

    // 2. Multi-substep pairwise conduction (strictly hot -> cold, zero overshoot, per-hop distance loss on heat pipes)
    const subSteps = 4
    const subDt = dt / subSteps
    for (let s = 0; s < subSteps; s++) {
      for (const e of edges) {
        const tA = e.a.getT()
        const tB = e.b.getT()
        const diff = tA - tB
        if (Math.abs(diff) < 0.05) continue
        const aHot = diff > 0
        const hot = aHot ? e.a : e.b
        const cold = aHot ? e.b : e.a
        const absDiff = Math.abs(diff)
        const cEff = (hot.cap * cold.cap) / (hot.cap + cold.cap)
        const qMax = cEff * absDiff * 0.85
        const qOut = Math.min(qMax, e.k * absDiff * subDt)
        if (qOut <= 1e-5) continue
        const lossFrac = e.hasHP ? HEAT_PIPE_HOP_LOSS : 0
        const qIn = qOut * (1 - lossFrac)
        hot.setT(Math.max(-40, Math.min(3200, hot.getT() - qOut / hot.cap)))
        cold.setT(Math.max(-40, Math.min(3200, cold.getT() + qIn / cold.cap)))
        if (lossFrac > 0) {
          const qLost = qOut - qIn
          const lx = hot.kind === 'hp' ? hot.x : cold.x
          const ly = hot.kind === 'hp' ? hot.y : cold.y
          if (inBounds(lx, ly) && game.world.envTempGrid[ly]) {
            const envCap = 120 * getTileThermalCap(game, lx, ly)
            game.world.envTempGrid[ly][lx] = Math.max(
              -40,
              Math.min(2000, getEnvTemp(game, lx, ly) + (qLost * 0.35) / envCap),
            )
          }
        }
        hot.fluxSum += qOut
        cold.fluxSum += qIn
        if (hot.kind === 'hp' && qOut > hot.bestOutFlux) {
          hot.bestOutFlux = qOut
          hot.bestOutDir = aHot ? e.dirAtoB : e.dirBtoA
        }
      }
    }

    // 3. Record thermal power telemetry & work status for all conduits
    for (const { x, y, b } of thermalConduits) {
      const n = nodeMap.get(b)
      const flux = n ? n.fluxSum : 0
      const transferKW = dt > 1e-5 ? Math.round((flux / Math.max(0.016, dt)) * 0.018) : 0
      b.lastTransferKW = transferKW
      if (b.type === 'heat_pipe') {
        b.heatFlowDir = n && n.bestOutFlux > 0.05 ? n.bestOutDir : -1
        const tag =
          transferKW > 0
            ? `导热中 ${transferKW}kW (${Math.round(b.temp)}°C)`
            : `热平衡 (${Math.round(b.temp)}°C)`
        recordBuildingWork(b, dt, transferKW > 0, tag)
      } else {
        const envNow = Math.round(getEnvTemp(game, x, y))
        const tag =
          transferKW > 0
            ? `换热中 ${transferKW}kW (${Math.round(b.temp)}°C · 空气${envNow}°C)`
            : `热平衡 (空气${envNow}°C)`
        recordBuildingWork(b, dt, transferKW > 0, tag)
      }
    }
  }
}
