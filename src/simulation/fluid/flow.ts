import { trackRate } from './meter'
import { opposite } from '@/world/space/geometry'
import { pipeLiquidRate, hydraulic } from './liquids'
import { resolveThroughBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { getTankExtensions, getTankHost } from '@/buildings/tanks'
import { DIRECTIONS } from '@/core/directions'
import type { GameState } from '@/core/types/game'
import type { Amounts, FluidKind } from '@/core/types/material'
import { COLS, DX, DY, ROWS } from '@/data/balance'
import { FLUIDS, isFluidId } from '@/data/fluids'
import { deliverFluidToHub } from '@/progression/stages'
import { pipeSpan } from './head'
import { METRIC } from '@/data/scale'
import { getPipeThermalFlowFactor } from '@/simulation/chemistry/remelt'
import { mixFluidMapInto } from '@/simulation/fluid/mixing'
import {
  ensureFluidsMap,
  getFluidMapKind,
  getFluidTotal,
  getPressureTier,
  getPrimaryFluidKey,
  getTankPortPressure,
  getTankVerticalLayers,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, inBounds, isHub } from '@/world/grid'

export function transferFluids(game: GameState, dt: number) {
  // Pass 3: Pressure-driven flow between connected same-tier pipes, valves, and tanks
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const a = getBuildingAt(game, x, y)
      if (a?.type === 'vent' && a.dischargedSL && dt > 0) a.ventRate += a.dischargedSL / dt
      if (!a || !isContainer(a)) continue
      let flowed = !!a.head?.flowLS
      let outVolTick = (a.head?.flowLS ?? 0) * dt,
        gasSent = 0
      const initTot = syncLegacyFluidFields(a)
      const aKind = getFluidMapKind(a.fluids)
      if (aKind && initTot > 0.01) {
        const srcTiles = isTankBuilding(a)
          ? [{ x, y, obj: a }, ...getTankExtensions(game, x, y).map((e) => ({ x: e.x, y: e.y, obj: e.b }))]
          : [{ x, y, obj: a }]
        for (const st of srcTiles) {
          for (const d of DIRECTIONS) {
            const aTot = syncLegacyFluidFields(a)
            if (aTot <= 0.01) break
            if (isPortClosed(st.obj, d)) continue
            if (a.type === 'valve' && (!a.open || d !== a.dir)) continue
            const rawNx = st.x + DX[d]
            const rawNy = st.y + DY[d]
            if (!inBounds(rawNx, rawNy)) continue
            const resolved = resolveThroughBridge(game, rawNx, rawNy, d)
            const nx = resolved.x,
              ny = resolved.y,
              rawB = resolved.b
            if (isHub(game, nx, ny)) {
              const sendMap = isTankBuilding(a)
                ? filterTankPortFluidMap(game, x, y, a, st.obj, d, a.fluids)
                : a.fluids
              const sendMapTot = getFluidTotal(sendMap)
              const sendKind = getFluidMapKind(sendMap) || aKind
              if (sendMapTot <= 0.005) continue
              const sendCap =
                (sendKind === 'gas'
                  ? Math.min(sendMapTot * 0.55, 1600 * dt)
                  : Math.min(sendMapTot * 0.65, 36 * dt)) * getPipeThermalFlowFactor(a)
              const moved = deliverFluidToHub(game, sendMap, sendCap, nx, ny)
              if (moved > 1e-5) {
                const frac = Math.min(1, moved / sendMapTot)
                for (const [k, amount] of Object.entries(sendMap)) {
                  a.fluids[k] = Math.max(0, (a.fluids[k] || 0) - amount * frac)
                  if ((a.fluids[k] ?? 0) <= 0) delete a.fluids[k]
                }
                syncLegacyFluidFields(a)
                flowed = true
                outVolTick += moved
                trackRate(a, d, moved / dt, sendKind === 'gas')
                if (sendKind === 'gas') gasSent += moved
                if (resolved.bridges && resolved.bridges.length) {
                  const pKey = getPrimaryFluidKey(a.fluids) || a.fluidType
                  const col = pKey && FLUIDS[pKey] ? FLUIDS[pKey].color : '#38bdf8'
                  for (const br of resolved.bridges) {
                    if (d % 2 === 0) {
                      br.nsPulse = 0.22
                      br.nsColor = col
                    } else {
                      br.ewPulse = 0.22
                      br.ewColor = col
                    }
                  }
                }
              }
              continue
            }
            if (!rawB) continue
            if (isPortClosed(rawB, (d + 2) % 4)) continue
            let b = rawB
            const bPortObj = rawB
            if (rawB.type === 'tank_ext') {
              const th = getTankHost(game, nx, ny)
              if (!th || th.b === a) continue // skip internal wall or unattached ext
              b = th.b
            } else if (b === a) {
              continue
            }
            if (!isContainer(b) || (a.head && b.head)) continue
            if (getPressureTier(a.type) !== getPressureTier(b.type)) continue
            if (rawB.type === 'valve' && (!rawB.open || d !== rawB.dir)) continue

            const pA = isTankBuilding(a) ? getTankPortPressure(a, d, st.obj) : a.pressure
            const pB = isTankBuilding(b) ? getTankPortPressure(b, (d + 2) % 4, bPortObj) : b.pressure
            const dP = pA - pB
            if (dP > 0.01) {
              const metric = game.world.space.scale === METRIC
              const { section, friction } = pipeSpan(
                game.world.space,
                d,
                0,
                a,
                b,
                1,
                metric ? resolved.bridges.length : 0,
              )
              const vFactor = section * getPipeThermalFlowFactor(a)
              const sendLayerMap = (subMap: Amounts, phaseKind: FluidKind, source = a.fluids) => {
                const subTot = getFluidTotal(subMap)
                if (subTot <= 0.01) return false
                const maxFlow =
                  (phaseKind === 'gas'
                    ? Math.min(subTot * 0.45, dP * 1600 * dt, 3600 * dt) / friction
                    : Math.min(
                        subTot * 0.65,
                        pipeLiquidRate(dP, hydraulic(subMap).viscosity, pA, 1200, metric ? friction : 1) * dt,
                      ) / (metric ? 1 : friction)) * vFactor
                const moved = mixFluidMapInto(b, subMap, maxFlow, a.temp)
                if (moved > 1e-5) {
                  const frac = Math.min(1, moved / subTot)
                  for (const [k, amount] of Object.entries(subMap)) {
                    source[k] = (source[k] ?? 0) - amount * frac
                    if ((source[k] ?? 0) <= 0) delete source[k]
                  }
                  syncLegacyFluidFields(a)
                  trackRate(a, d, moved / dt, phaseKind === 'gas')
                  trackRate(b, opposite[d], -moved / dt, phaseKind === 'gas')
                  if (resolved.bridges.length > 0) {
                    const pKey = getPrimaryFluidKey(subMap)
                    const col =
                      pKey && FLUIDS[pKey]
                        ? FLUIDS[pKey].color
                        : getPressureTier(a.type) === 'high'
                          ? '#f59e0b'
                          : '#38bdf8'
                    for (const br of resolved.bridges) {
                      if (d % 2 === 0) {
                        br.nsPulse = 0.22
                        br.nsColor = col
                      } else {
                        br.ewPulse = 0.22
                        br.ewColor = col
                      }
                    }
                  }
                  outVolTick += moved
                  if (phaseKind === 'gas') gasSent += moved
                  flowed = true
                  return true
                }
                return false
              }
              if (isTankBuilding(a)) {
                const isTopPort = (('topPortMask' in st.obj ? st.obj.topPortMask : 0) & (1 << d)) !== 0
                const selected = filterTankPortFluidMap(game, x, y, a, st.obj, d, a.fluids)
                if (!a.legacy || !st.obj.legacy) {
                  const kind = getFluidMapKind(selected)
                  if (kind) sendLayerMap(selected, kind)
                  continue
                }
                const layers = getTankVerticalLayers(a)
                const ordered = isTopPort ? layers : [...layers].reverse()
                const bKind = isTankBuilding(b) ? null : getFluidMapKind(ensureFluidsMap(b))
                for (const lyr of ordered) {
                  if (bKind && lyr.pipeKind !== bKind) continue
                  const filteredMap: Amounts = {}
                  let hasAny = false
                  for (const [fk, fv] of Object.entries(lyr.map)) {
                    if (fv <= 1e-5 || !isFluidId(fk)) continue
                    if (selected[fk]) {
                      filteredMap[fk] = fv
                      hasAny = true
                    }
                  }
                  if (!hasAny) continue
                  if (sendLayerMap(filteredMap, lyr.pipeKind)) break
                }
              } else {
                // Retained vapour can escape to a tank or an existing gas line.
                if (
                  a.held &&
                  getFluidMapKind(a.held) === 'gas' &&
                  (isTankBuilding(b) || getFluidMapKind(b.fluids) === 'gas')
                ) {
                  sendLayerMap(a.held, 'gas', a.held)
                } else sendLayerMap(a.fluids, aKind)
              }
            }
          }
        }
      }
      if (a.volL > 0 || a.frozen) getPipeThermalFlowFactor(a)
      else a.solidifiedWarn = false
      if (isTankBuilding(a)) a.lastGasFlow = dt > 0 ? gasSent / dt : 0
      a.lastFlowLS = dt > 1e-5 ? outVolTick / dt : 0
      const tag =
        a.type === 'valve' && !a.open
          ? '已关闭'
          : a.solidifiedWarn
            ? '低温半凝固'
            : flowed
              ? '流动中'
              : a.volL > 0
                ? '保压储存'
                : '空管'
      recordBuildingWork(a, dt, flowed, tag)
    }
  }
}
